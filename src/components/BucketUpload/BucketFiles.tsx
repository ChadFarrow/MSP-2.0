// Pick or drop the album's songs and art (a whole folder or single files),
// check where each file goes, and upload them. After the upload the tracks
// and the album art point at the bucket, with real sizes and lengths.
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { useFeed } from '../../store/feedStore';
import {
  contentCodedName,
  mimeForFile,
  parseTargetValue,
  planFiles,
  retarget,
  sha256OfBlob,
  targetValue,
} from '../../utils/bucketFiles';
import type { FileRow, PickedFile } from '../../utils/bucketFiles';
import { feedKey, mediaKey, publicUrlFor } from '../../utils/bucketHost';
import { BucketError, feedGuidOf, getObjectText, uploadMedia } from '../../utils/bucketUpload';
import type { MediaItem, UploadContext } from '../../utils/bucketUpload';
import { uploadActions } from '../../utils/bucketFeed';
import type { UploadedFile } from '../../utils/bucketFeed';
import { touchSession } from '../../utils/bucketKeys';
import type { BucketSession } from '../../utils/bucketKeys';
import { secondsToHHMMSS } from '../../utils/audioUtils';

/** The usual S3 limit for one upload (R2 and AWS docs, 2026-12-10); MSP does not do multipart uploads. */
const MAX_SINGLE_PUT_BYTES = 5 * 1024 ** 3;

interface Probe {
  durationSeconds?: number | null;
  width?: number | null;
  height?: number | null;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Read a local file's length or picture size through a media element on an object URL: no network. */
function probeFile(row: FileRow): Promise<Probe> {
  const url = URL.createObjectURL(row.file);
  const finish = (probe: Probe, cleanup: () => void) => {
    cleanup();
    URL.revokeObjectURL(url);
    return probe;
  };
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(finish({}, () => {})), 15000);
    if (row.kind === 'image') {
      const image = new Image();
      image.onload = () => { clearTimeout(timer); resolve(finish({ width: image.naturalWidth, height: image.naturalHeight }, () => {})); };
      image.onerror = () => { clearTimeout(timer); resolve(finish({}, () => {})); };
      image.src = url;
      return;
    }
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.muted = true;
    const cleanup = () => { audio.removeAttribute('src'); audio.load(); };
    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      const d = audio.duration;
      resolve(finish({ durationSeconds: Number.isFinite(d) && d > 0 ? d : null }, cleanup));
    };
    audio.onerror = () => { clearTimeout(timer); resolve(finish({ durationSeconds: null }, cleanup)); };
    audio.src = url;
  });
}

/** Every file under a dropped folder (webkitGetAsEntry), with its path inside the drop. */
async function filesFromDrop(items: DataTransferItemList): Promise<PickedFile[]> {
  const entries = Array.from(items)
    .map(item => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
    .filter((entry): entry is FileSystemEntry => !!entry);
  const out: PickedFile[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      out.push({ file, path: entry.fullPath.replace(/^\//, '') });
      return;
    }
    if (!entry.isDirectory) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries returns at most 100 entries per call: read until it returns none.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return out;
}

export function BucketFiles({ session, slug }: { session: BucketSession; slug: string }) {
  const { state, dispatch } = useFeed();
  const album = state.album;
  // The latest album at dispatch time: the upload awaits, and the artist can edit meanwhile.
  const albumRef = useRef(album);
  useEffect(() => { albumRef.current = album; }, [album]);

  const folderInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<FileRow[]>([]);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const take = (picked: PickedFile[]) => {
    setMessage(null);
    const planned = planFiles(picked, albumRef.current.tracks);
    setRows(planned);
    setProbes({});
    if (planned.length === 0) {
      setMessage({ type: 'error', text: 'No files to use. MSP takes audio files (MP3, M4A, FLAC, WAV and others) and JPG, PNG, WebP or GIF art.' });
      return;
    }
    for (const row of planned) {
      if (row.kind === 'other') continue;
      probeFile(row).then(probe => setProbes(prev => ({ ...prev, [row.id]: probe })));
    }
  };

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    take(files.map(file => ({ file, path: file.webkitRelativePath || file.name })));
    event.target.value = '';
  };

  const onDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    const fromEntries = event.dataTransfer.items?.length ? await filesFromDrop(event.dataTransfer.items).catch(() => []) : [];
    take(fromEntries.length ? fromEntries : Array.from(event.dataTransfer.files).map(file => ({ file, path: file.name })));
  };

  const audioRows = rows.filter(r => r.kind === 'audio');
  const isUsed = (row: FileRow): boolean => {
    if (row.target.type === 'skip') return false;
    if (row.target.type === 'track-art') {
      const audioRowId = row.target.audioRowId;
      const audio = rows.find(r => r.id === audioRowId);
      return !!audio && audio.target.type !== 'skip';
    }
    return true;
  };
  const used = rows.filter(isUsed);
  // A song whose length is still being read would go up with no duration.
  const probing = used.some(r => r.kind === 'audio' && !probes[r.id]);
  const tooLarge = used.filter(r => r.file.size > MAX_SINGLE_PUT_BYTES);
  const replacing = rows.filter(r => r.target.type === 'track' && album.tracks.find(t => t.id === (r.target as { trackId: string }).trackId)?.enclosureUrl);

  const upload = async () => {
    if (used.length === 0 || tooLarge.length) return;
    setMessage(null);
    const ctx: UploadContext = { target: session.target, credentials: session.credentials };
    touchSession();
    const uploaded = new Map<string, UploadedFile>();
    let doneCount = { uploaded: 0, skipped: 0 };
    try {
      // Another album already owns this folder: stop before any file lands in it.
      setBusy('Checking the folder name…');
      const existing = await getObjectText(ctx, feedKey(slug)).catch(error => {
        if (error instanceof BucketError && error.kind !== 'network') throw error;
        return null;
      });
      const existingGuid = existing ? feedGuidOf(existing.text) : null;
      if (existing && existingGuid !== albumRef.current.podcastGuid) {
        setMessage({ type: 'error', text: `Another feed is already at ${slug}.xml in this bucket. Change the folder name above, then upload again.` });
        return;
      }

      const items: (MediaItem & { rowIds: string[] })[] = [];
      for (let i = 0; i < used.length; i++) {
        const row = used[i];
        setBusy(`Reading file ${i + 1} of ${used.length}: ${row.path}`);
        const sha = await sha256OfBlob(row.file);
        const fallback = row.kind === 'audio' ? `track-${audioRows.indexOf(row) + 1}` : row.target.type === 'album-art' ? 'cover' : `art-${i + 1}`;
        const key = mediaKey(slug, contentCodedName(row.file.name, sha, fallback));
        const same = items.find(item => item.key === key);
        if (same) same.rowIds.push(row.id);
        else items.push({ key, file: row.file, sha256: sha, contentType: mimeForFile(row.file.name), rowIds: [row.id] });
      }

      await uploadMedia(ctx, items, (index, outcome) => {
        const item = items[index];
        if (outcome === 'started') {
          setBusy(`Uploading ${index + 1} of ${items.length}: ${item.key.split('/').pop()} (${formatBytes(item.file.size)})`);
          return;
        }
        touchSession();
        doneCount = { ...doneCount, [outcome]: doneCount[outcome] + 1 };
        for (const rowId of item.rowIds) {
          uploaded.set(rowId, { url: publicUrlFor(session.target, item.key), size: item.file.size, contentType: item.contentType, ...probes[rowId] });
        }
      });

      for (const action of uploadActions(albumRef.current, rows, uploaded)) dispatch(action);
      setRows([]);
      setProbes({});
      setMessage({
        type: 'success',
        text: `Done: ${doneCount.uploaded} uploaded${doneCount.skipped ? `, ${doneCount.skipped} already in the bucket` : ''}. The tracks and art now point at your bucket. Check the track order, then publish the feed below.`,
      });
    } catch (error) {
      // Keep what made it: fill in the files that are already in the bucket.
      if (uploaded.size) for (const action of uploadActions(albumRef.current, rows, uploaded)) dispatch(action);
      const reason = error instanceof BucketError ? error.message : 'The upload stopped.';
      setMessage({
        type: 'error',
        text: uploaded.size ? `${reason} The ${uploaded.size} files before it are in the bucket and filled in; upload again to send the rest.` : reason,
      });
    } finally {
      setBusy(null);
      touchSession();
    }
  };

  const optionsFor = (row: FileRow) => {
    if (row.kind === 'audio') {
      return [
        ...album.tracks.map((t, i) => ({ value: `track:${t.id}`, label: `Track ${i + 1}${t.title.trim() ? `: ${t.title.trim()}` : ''}` })),
        { value: 'new-track', label: 'A new track' },
        { value: 'skip', label: 'Not used' },
      ];
    }
    if (row.kind === 'image') {
      return [
        { value: 'album-art', label: 'Album art' },
        ...audioRows.map(a => ({ value: `art:${a.id}`, label: `Track art for ${a.file.name}` })),
        { value: 'skip', label: 'Not used' },
      ];
    }
    return [{ value: 'skip', label: 'Not used: not audio or art' }];
  };

  return (
    <div className="bucket-step">
      <h3 className="bucket-step-title">2. Songs and art</h3>
      <div
        className={`bucket-drop${dragging ? ' bucket-drop-active' : ''}`}
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p>Drop the album folder here, or:</p>
        <div className="bucket-actions">
          <button type="button" className="btn btn-primary" onClick={() => folderInput.current?.click()} disabled={!!busy}>Choose a folder</button>
          <button type="button" className="btn btn-secondary" onClick={() => filesInput.current?.click()} disabled={!!busy}>Choose files</button>
        </div>
        <input
          ref={folderInput}
          type="file"
          hidden
          multiple
          onChange={onPick}
          {...{ webkitdirectory: '', directory: '' }}
        />
        <input ref={filesInput} type="file" hidden multiple accept="audio/*,image/jpeg,image/png,image/webp,image/gif,.flac,.m4a,.opus" onChange={onPick} />
        <p className="bucket-hint">Songs become tracks in the order of their file names (2 before 10). A single song works too.</p>
      </div>

      {rows.length > 0 && (
        <>
          <div className="bucket-table-wrap">
            <table className="bucket-table">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Size</th>
                  <th scope="col">Length</th>
                  <th scope="col">Goes to</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const probe = probes[row.id];
                  const lengthText = row.kind === 'audio'
                    ? probe ? (probe.durationSeconds ? secondsToHHMMSS(probe.durationSeconds) : 'unknown') : '…'
                    : row.kind === 'image' && probe?.width ? `${probe.width}×${probe.height}` : '';
                  const replaces = row.target.type === 'track' ? album.tracks.find(t => t.id === (row.target as { trackId: string }).trackId)?.enclosureUrl : '';
                  return (
                    <tr key={row.id} className={isUsed(row) ? '' : 'bucket-row-unused'}>
                      <td className="bucket-file-name">
                        {row.path}
                        {replaces && <span className="bucket-hint"> Replaces the file this track has now.</span>}
                      </td>
                      <td className="bucket-meta" data-label="Size">{formatBytes(row.file.size)}</td>
                      <td className="bucket-meta" data-label={lengthText ? (row.kind === 'image' ? 'Pixels' : 'Length') : undefined}>{lengthText}</td>
                      <td>
                        <select
                          className="form-input bucket-select"
                          aria-label={`Where ${row.path} goes`}
                          value={targetValue(row.target)}
                          disabled={row.kind === 'other' || !!busy}
                          onChange={e => setRows(prev => retarget(prev, row.id, parseTargetValue(e.target.value)))}
                        >
                          {optionsFor(row).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {replacing.length > 0 && (
            <p className="bucket-message bucket-warning">
              {replacing.length === 1 ? 'One track has' : `${replacing.length} tracks have`} a file already. The upload replaces the link; the track keeps its GUID,
              so apps do not show it as a new episode.
            </p>
          )}
          {tooLarge.length > 0 && (
            <p className="bucket-message bucket-error">{tooLarge.map(r => r.path).join(', ')}: over 5 GB, which is too large for one upload.</p>
          )}
          <div className="bucket-actions">
            <button type="button" className="btn btn-primary" onClick={upload} disabled={!!busy || probing || used.length === 0 || tooLarge.length > 0}>
              {probing ? 'Reading song lengths…' : `Upload ${used.length} ${used.length === 1 ? 'file' : 'files'}`}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => { setRows([]); setProbes({}); }} disabled={!!busy}>Clear</button>
          </div>
        </>
      )}
      {busy && <p className="bucket-message" role="status">{busy}</p>}
      {message && <p className={`bucket-message ${message.type === 'error' ? 'bucket-error' : 'bucket-success'}`} role={message.type === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    </div>
  );
}
