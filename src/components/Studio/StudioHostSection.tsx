// The "File host" section of the album editor, for "Studio's way"
// (docs/studio-parity.md): put this release on one of the artist's file
// hosts, in its own folder, with short file names.
//
// - "Add tracks" takes songs and a cover from this computer and names them
//   (01-first-song.mp3, cover.jpg); a file on the host already keeps its name.
// - "Copy the Files Here" reads songs and art from their old addresses (a
//   release copied from another host), when that host lets a web page read them.
// - "Write" (S3) writes the songs, the cover, then the feed. "Make the .zip"
//   (Manual upload) gives the same folders as one .zip file.
// - Before a feed is replaced, MSP compares it with the copy it wrote last
//   ("Edited elsewhere"): Write MSP's Version, or Load the Host's Version.
// - "Test the Links" reads each public address again.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFeed } from '../../store/feedStore';
import type { Album, Track } from '../../types/feed';
import { createEmptyTrack } from '../../types/feed';
import { getMediaDuration, secondsToHHMMSS } from '../../utils/audioUtils';
import { formatSaveBlockers, getSaveBlockers } from '../../utils/feedChecks';
import { parseRssFeed } from '../../utils/xmlParser';
import { planAddedFiles } from '../../utils/studio/addTracks';
import type { FileFacts, PlannedFile } from '../../utils/studio/addTracks';
import { checkAddresses } from '../../utils/studio/addressCheck';
import type { AddressResult } from '../../utils/studio/addressCheck';
import { buildHostFeedXml, feedLastBuildDate, feedPodcastGuid } from '../../utils/studio/feedOutput';
import {
  addressTargets,
  findPlacement,
  objectKey,
  placementFeedPath,
  placementFolder,
  publicUrl,
  withPlacement,
} from '../../utils/studio/fileHosts';
import type { FileHost, PlacedFile, Placement } from '../../utils/studio/fileHosts';
import { extensionFor, folderName, LAYOUT_LABELS, mimeTypeFor } from '../../utils/studio/layout';
import { FEED_CACHE_CONTROL, FEED_CONTENT_TYPE, getText, MEDIA_CACHE_CONTROL, putFile } from '../../utils/studio/s3Store';
import { zipFiles } from '../../utils/studio/zip';
import { providerById } from '../../utils/bucketProviders';
import type { ProviderId } from '../../utils/bucketProviders';
import { BetaTag } from '../BetaTag';
import { Section } from '../Section';
import { browserAddressNetwork, downloadBytes } from './addressNetwork';
import { openFileHosts, s3SessionFor, updateStudio, useStudioSnapshot } from './studioStore';
import './Studio.css';

/** A file chosen on this computer (or copied from an old address), not yet on the host. */
interface PendingFile {
  path: string;
  role: 'audio' | 'image';
  trackId: string | null;
  file: Blob;
  name: string;
  size: number;
  type: string;
  replaces: boolean;
  durationSeconds?: number | null;
}

interface Conflict {
  hostedXml: string;
  hostedDate: Date | null;
  myDate: Date | null;
}

const ACCEPT = 'audio/*,image/*,.mp3,.m4a,.flac,.wav,.ogg,.opus,.jpg,.jpeg,.png,.webp';

function fileFacts(files: File[]): FileFacts[] {
  return files.map(f => ({ name: f.name, type: f.type, size: f.size }));
}

function formatBytes(size: number): string {
  if (size >= 1_000_000) return `${(size / 1_000_000).toFixed(1)} MB`;
  if (size >= 1000) return `${Math.round(size / 1000)} KB`;
  return `${size} bytes`;
}

function newer(a: Date | null, b: Date | null): string {
  if (!a || !b) return 'MSP can not tell which file is newer.';
  if (a.getTime() === b.getTime()) return 'Both have the same date, but the files are different.';
  return a > b ? 'MSP\'s version is newer.' : 'The host\'s version is newer.';
}

export function StudioHostSection() {
  const { state, dispatch } = useFeed();
  const album = state.album;
  const albumRef = useRef(album);
  useEffect(() => {
    albumRef.current = album;
  }, [album]);
  const { studio, unlocked } = useStudioSnapshot();
  const placement = findPlacement(studio, album.podcastGuid);
  const [chosenHostId, setChosenHostId] = useState<string>('');
  const hostId = placement?.hostId ?? (studio.hosts.some(h => h.id === chosenHostId) ? chosenHostId : studio.hosts[0]?.id ?? '');
  const host = studio.hosts.find(h => h.id === hostId) ?? null;
  const [artistInput, setArtistInput] = useState<string | null>(null);
  const [releaseInput, setReleaseInput] = useState<string | null>(null);
  const artistFolder = placement?.artistFolder ?? folderName(artistInput ?? album.author, 'artist');
  const releaseFolder = placement?.releaseFolder ?? folderName(releaseInput ?? album.title, 'release');
  const [picked, setPicked] = useState<{ files: File[]; plan: PlannedFile[] } | null>(null);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [results, setResults] = useState<Record<string, AddressResult>>({});
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // A different release in the editor starts clean.
  const guid = album.podcastGuid;
  useEffect(() => {
    setPicked(null);
    setPending([]);
    setLog([]);
    setError(null);
    setDone(null);
    setConflict(null);
    setResults({});
    setArtistInput(null);
    setReleaseInput(null);
  }, [guid]);

  const folderPath = host ? placementFolder(host, { artistFolder, releaseFolder }) : '';
  const feedPath = host ? (placement?.files.find(f => f.role === 'feed')?.path ?? placementFeedPath(host, { artistFolder, releaseFolder })) : '';
  const feedUrl = host ? publicUrl(host, feedPath) : '';
  const needsKey = host?.kind === 's3' && !unlocked.has(host.id);

  const offHost = useMemo(() => {
    if (!host) return [];
    const base = publicUrl(host, '').replace(/\/?$/, '/');
    const list: { url: string; role: 'audio' | 'image'; trackId: string | null }[] = [];
    if (album.imageUrl && !album.imageUrl.startsWith(base) && !pending.some(p => p.role === 'image')) {
      list.push({ url: album.imageUrl, role: 'image', trackId: null });
    }
    for (const track of album.tracks) {
      if (track.enclosureUrl && !track.enclosureUrl.startsWith(base) && !pending.some(p => p.trackId === track.id)) {
        list.push({ url: track.enclosureUrl, role: 'audio', trackId: track.id });
      }
    }
    return list;
  }, [album, host, pending]);

  if (studio.hosts.length === 0) {
    return (
      <Section title="File Host" icon="🗂️" defaultOpen={false}>
        <p className="studio-muted">
          <BetaTag /> Put this release on your own file host, in its own folder: an S3 or R2 bucket that MSP writes to,
          or a folder that you upload yourself.
        </p>
        <button type="button" className="btn btn-primary btn-small" onClick={() => openFileHosts({ name: 'add' })}>Add a File Host</button>
      </Section>
    );
  }

  const placedFiles = placement?.files ?? [];

  const onPick = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list);
    const plan = planAddedFiles(
      fileFacts(files),
      album.tracks.map(t => ({ id: t.id, title: t.title })),
      folderPath,
      [...placedFiles, ...pending.map(p => ({ path: p.path, role: p.role, trackId: p.trackId ?? undefined }))]
    );
    setPicked({ files, plan });
    if (inputRef.current) inputRef.current.value = '';
  };

  const addPicked = () => {
    if (!picked) return;
    const added: PendingFile[] = [];
    let nextNumber = album.tracks.length;
    for (const row of picked.plan) {
      const file = picked.files[row.fileIndex];
      if (row.role === 'skip') continue;
      let trackId = row.role === 'audio' ? row.trackId : null;
      if (row.role === 'audio' && trackId === null) {
        nextNumber += 1;
        const track: Track = { ...createEmptyTrack(nextNumber), title: row.title };
        dispatch({ type: 'ADD_TRACK', payload: track });
        trackId = track.id;
      }
      added.push({
        path: row.path,
        role: row.role === 'audio' ? 'audio' : 'image',
        trackId,
        file,
        name: file.name,
        size: file.size,
        type: mimeTypeFor(extensionFor(row.path, file.type)),
        replaces: row.replaces,
      });
    }
    setPending(prev => [...prev.filter(p => !added.some(a => a.path === p.path || (a.trackId && a.trackId === p.trackId) || (a.role === 'image' && p.role === 'image'))), ...added]);
    setPicked(null);
    setDone(null);
    // Read each song's length in the background, for the duration field.
    for (const item of added.filter(a => a.role === 'audio')) {
      const objectUrl = URL.createObjectURL(item.file);
      void getMediaDuration(objectUrl).then(seconds => {
        URL.revokeObjectURL(objectUrl);
        setPending(prev => prev.map(p => (p.path === item.path ? { ...p, durationSeconds: seconds } : p)));
      });
    }
  };

  const copyHere = async () => {
    if (!host) return;
    setBusy(true);
    setError(null);
    const taken = [...placedFiles, ...pending.map(p => ({ path: p.path, role: p.role, trackId: p.trackId ?? undefined }))];
    const fetched: File[] = [];
    const fixed = new Map<number, string>();
    const failed: string[] = [];
    for (const item of offHost) {
      try {
        const response = await fetch(item.url, { credentials: 'omit', cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        const fileName = decodeURIComponent(new URL(item.url).pathname.split('/').pop() || (item.role === 'image' ? 'cover.jpg' : 'track.mp3'));
        if (item.trackId) fixed.set(fetched.length, item.trackId);
        const named = item.role === 'image' ? `cover.${extensionFor(fileName, blob.type)}` : fileName;
        fetched.push(new File([blob], named, { type: blob.type }));
      } catch {
        failed.push(item.url);
      }
    }
    setBusy(false);
    if (fetched.length > 0) {
      const plan = planAddedFiles(fileFacts(fetched), album.tracks.map(t => ({ id: t.id, title: t.title })), folderPath, taken, fixed);
      setPicked({ files: fetched, plan });
    }
    if (failed.length > 0) {
      setError(
        `MSP could not read ${failed.length} file${failed.length === 1 ? '' : 's'} at the old address: that host does not let a web page read them. ` +
        `Download ${failed.length === 1 ? 'it' : 'them'} yourself and use Add Tracks. (${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ', …' : ''})`
      );
    }
  };

  /** The release with the addresses, sizes and lengths of the pending files filled in. */
  const filledAlbum = (target: FileHost): Album => {
    const current = albumRef.current;
    let next: Album = { ...current, tracks: [...current.tracks] };
    for (const item of pending) {
      const url = publicUrl(target, item.path);
      if (item.role === 'image') {
        next = { ...next, imageUrl: url };
        continue;
      }
      const index = next.tracks.findIndex(t => t.id === item.trackId);
      if (index < 0) continue;
      const track = next.tracks[index];
      const seconds = item.durationSeconds;
      next.tracks[index] = {
        ...track,
        enclosureUrl: url,
        enclosureLength: String(item.size),
        enclosureType: item.type,
        duration: seconds && seconds > 0 ? secondsToHHMMSS(Math.round(seconds)) : track.duration,
      };
    }
    return next;
  };

  /** Copy the filled-in fields to the editor, each by track id, looked up now. */
  const applyFills = (filled: Album) => {
    for (const item of pending) {
      if (item.role === 'image') continue;
      const index = albumRef.current.tracks.findIndex(t => t.id === item.trackId);
      const track = filled.tracks.find(t => t.id === item.trackId);
      if (index < 0 || !track) continue;
      dispatch({
        type: 'UPDATE_TRACK',
        payload: { index, track: { enclosureUrl: track.enclosureUrl, enclosureLength: track.enclosureLength, enclosureType: track.enclosureType, duration: track.duration } },
      });
    }
    if (pending.some(p => p.role === 'image')) dispatch({ type: 'UPDATE_ALBUM', payload: { imageUrl: filled.imageUrl } });
  };

  const readHosted = async (target: FileHost): Promise<string | null | 'unreadable'> => {
    if (target.kind === 's3') {
      const session = s3SessionFor(target.id);
      return session ? getText(session, objectKey(target, feedPath)) : 'unreadable';
    }
    const read = await browserAddressNetwork.readFeed(feedUrl);
    if ('text' in read) return read.text;
    return read.missing ? null : 'unreadable';
  };

  const write = async (force = false) => {
    if (!host) return;
    setError(null);
    setDone(null);
    setLog([]);
    const filled = filledAlbum(host);
    const blockers = getSaveBlockers({ feedType: 'album', album: filled, publisherFeed: null }, 'publish');
    if (blockers.length > 0) return setError(formatSaveBlockers(blockers));
    const session = host.kind === 's3' ? s3SessionFor(host.id) : null;
    if (host.kind === 's3' && !session) return setError('Unlock this host with its key first.');
    setBusy(true);
    try {
      if (!force) {
        const hosted = await readHosted(host);
        if (typeof hosted === 'string' && hosted !== 'unreadable') {
          const hostedGuid = feedPodcastGuid(hosted)?.trim().toLowerCase();
          if (hostedGuid && hostedGuid !== album.podcastGuid.trim().toLowerCase()) {
            setError(`The address ${feedUrl} has the feed of another release. Change the folder names of this release.`);
            return;
          }
          // "Edited elsewhere": the hosted file is not the one MSP wrote last.
          if (!placement?.lastFeedXml || hosted !== placement.lastFeedXml) {
            setConflict({ hostedXml: hosted, hostedDate: feedLastBuildDate(hosted), myDate: placement?.lastFeedXml ? feedLastBuildDate(placement.lastFeedXml) : null });
            return;
          }
        }
      }
      setConflict(null);
      const now = new Date();
      const { album: written, xml } = buildHostFeedXml(filled, feedUrl, now);
      if (host.kind === 's3' && session) {
        const acl = host.s3 ? providerById(host.s3.provider as ProviderId).publicAcl : false;
        for (const item of pending) {
          const key = objectKey(host, item.path);
          await putFile(session, key, item.file, item.type, MEDIA_CACHE_CONTROL, acl);
          setLog(prev => [...prev, `Wrote ${key}`]);
        }
        await putFile(session, objectKey(host, feedPath), xml, FEED_CONTENT_TYPE, FEED_CACHE_CONTROL, acl);
        setLog(prev => [...prev, `Wrote the feed ${objectKey(host, feedPath)}`]);
      } else {
        const entries = [];
        for (const item of pending) {
          entries.push({ path: objectKey(host, item.path), data: new Uint8Array(await item.file.arrayBuffer()), modified: now });
        }
        entries.push({ path: objectKey(host, feedPath), data: new TextEncoder().encode(xml), modified: now });
        downloadBytes(zipFiles(entries), `${releaseFolder}.zip`, 'application/zip');
        setLog(prev => [...prev, `Made ${releaseFolder}.zip with ${entries.length} files`]);
      }
      applyFills(filled);
      const files: PlacedFile[] = [
        ...placedFiles.filter(f => !pending.some(p => p.path === f.path || (p.trackId && f.trackId === p.trackId) || (p.role === 'image' && f.role === 'image')) && f.role !== 'feed'),
        ...pending.map(p => ({ path: p.path, role: p.role, ...(p.trackId ? { trackId: p.trackId } : {}), size: p.size, type: p.type })),
        { path: feedPath, role: 'feed' as const, type: FEED_CONTENT_TYPE },
      ];
      const next: Placement = {
        ...(placement ?? { moves: [] }),
        podcastGuid: album.podcastGuid,
        hostId: host.id,
        title: album.title,
        artistFolder,
        releaseFolder,
        files,
        album: written,
        lastFeedXml: xml,
        lastWrittenAt: now.toISOString(),
      };
      updateStudio(s => withPlacement(s, next));
      setPending([]);
      setResults({});
      setDone(
        host.kind === 's3'
          ? `The release is on ${host.name}. Use the Podping button so podcast apps read it.`
          : `Upload the files of ${releaseFolder}.zip to ${publicUrl(host, '')}, with their folders. Then use Test the Links.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const useHosted = () => {
    if (!conflict || !host) return;
    let parsed: Album;
    try {
      parsed = parseRssFeed(conflict.hostedXml);
    } catch {
      setError('MSP could not read the hosted file as a feed.');
      return;
    }
    dispatch({ type: 'SET_ALBUM', payload: parsed });
    if (placement) updateStudio(s => withPlacement(s, { ...placement, album: parsed, lastFeedXml: conflict.hostedXml }));
    setConflict(null);
    setPending([]);
    setDone("MSP opened the host's version. It replaces MSP's version in the editor.");
  };

  const check = async () => {
    if (!host || !placement) return;
    setChecking(true);
    setResults({});
    await checkAddresses(addressTargets(host, [placement]), browserAddressNetwork, result => setResults(prev => ({ ...prev, [result.url]: result })));
    setChecking(false);
  };

  const statusText = (r: AddressResult) => ({ ok: '✅ There', loads: '✅ Loads', missing: '❌ Missing', different: '⚠️ Different', unreadable: '⚠️ Not read' }[r.status]);

  return (
    <Section title="File Host" icon="🗂️" defaultOpen={!!placement}>
      <div className="studio-section beta-field">
        <p className="studio-muted"><BetaTag /> Put this release on your file host, in its own folder with short file names.</p>
        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="studio-release-host">File host</label>
            <select
              id="studio-release-host"
              className="form-select"
              value={hostId}
              disabled={!!placement}
              onChange={e => setChosenHostId(e.target.value)}
            >
              {studio.hosts.map(h => <option key={h.id} value={h.id}>{h.name} ({h.kind === 's3' ? 'S3' : 'manual upload'})</option>)}
            </select>
          </div>
          {host?.layout === 'artist' && (
            <div className="form-group">
              <label className="form-label" htmlFor="studio-artist-folder">Artist folder</label>
              <input id="studio-artist-folder" className="form-input" value={artistFolder} disabled={!!placement} onChange={e => setArtistInput(e.target.value)} />
            </div>
          )}
          <div className="form-group">
            <label className="form-label" htmlFor="studio-release-folder">Release folder</label>
            <input id="studio-release-folder" className="form-input" value={releaseFolder} disabled={!!placement} onChange={e => setReleaseInput(e.target.value)} />
          </div>
        </div>
        {host && (
          <p className="studio-muted">
            {LAYOUT_LABELS[host.layout]}. Feed address: <code className="studio-feed-url">{feedUrl}</code>
            {placement ? ' — the release is on this host, so it keeps its address.' : ''}
          </p>
        )}

        <div
          className="studio-drop"
          onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); onPick(e.dataTransfer.files); }}
        >
          <label className="btn btn-secondary btn-small studio-pick">
            Add Tracks…
            <input ref={inputRef} type="file" multiple accept={ACCEPT} hidden onChange={e => onPick(e.target.files)} />
          </label>
          <span className="studio-muted"> or drop songs and a cover here.</span>
          {offHost.length > 0 && (
            <button type="button" className="btn btn-secondary btn-small" onClick={copyHere} disabled={busy}>
              Copy {offHost.length} File{offHost.length === 1 ? '' : 's'} Here
            </button>
          )}
        </div>

        {picked && (
          <div className="studio-plan-box" aria-label="Files to add">
            <table className="studio-table">
              <thead><tr><th>File</th><th>Name on the host</th><th>Track</th></tr></thead>
              <tbody>
                {picked.plan.map(row => (
                  <tr key={row.fileIndex} className={row.role === 'skip' ? 'studio-skip' : ''}>
                    <td>{picked.files[row.fileIndex].name}</td>
                    <td>{row.role === 'skip' ? <em>{row.reason}</em> : <code>{row.path}</code>}{row.role !== 'skip' && row.replaces ? ' (replaces the file on the host)' : ''}</td>
                    <td>{row.role === 'audio' ? (row.trackId ? `${row.position}. ${row.title}` : `New track ${row.position}: ${row.title}`) : row.role === 'cover' ? 'Cover' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="studio-actions">
              <button type="button" className="btn btn-primary btn-small" onClick={addPicked} disabled={picked.plan.every(r => r.role === 'skip')}>Add</button>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setPicked(null)}>Cancel</button>
            </div>
          </div>
        )}

        {pending.length > 0 && (
          <div aria-label="Files to write">
            <p className="studio-label">Not on the host yet</p>
            <ul className="studio-tree">
              {pending.map(p => (
                <li key={p.path}><code>{host ? objectKey(host, p.path) : p.path}</code> <span className="studio-muted">{formatBytes(p.size)}{p.replaces ? ', replaces the file on the host' : ''}</span></li>
              ))}
            </ul>
          </div>
        )}

        {conflict && (
          <div className="studio-conflict" role="alert">
            <p><strong>Edited elsewhere.</strong> The feed file on the host is not the one MSP wrote last.</p>
            <p className="studio-muted">
              MSP's version: {conflict.myDate ? conflict.myDate.toUTCString() : 'not written from this browser'}.
              Host's version: {conflict.hostedDate ? conflict.hostedDate.toUTCString() : 'no date'}. {newer(conflict.myDate, conflict.hostedDate)}
            </p>
            <div className="studio-actions">
              <button type="button" className="btn btn-primary btn-small" onClick={() => void write(true)} disabled={busy}>Write MSP's Version</button>
              <button type="button" className="btn btn-secondary btn-small" onClick={useHosted} disabled={busy}>Load the Host's Version</button>
            </div>
          </div>
        )}

        {log.length > 0 && <ol className="studio-log" aria-label="Steps">{log.map((line, i) => <li key={i}>{line}</li>)}</ol>}
        {error && <p className="studio-error" role="alert">{error}</p>}
        {done && <p className="studio-ok" role="status">{done}</p>}

        <div className="studio-actions">
          {host && (
            <button type="button" className="btn btn-primary" onClick={() => void write()} disabled={busy || needsKey || !!conflict}>
              {busy ? 'Working…' : host.kind === 's3' ? `Write to ${host.name}` : 'Make the .zip'}
            </button>
          )}
          {needsKey && host && <button type="button" className="btn btn-secondary" onClick={() => openFileHosts({ name: 'key', hostId: host.id })}>Unlock with Key</button>}
          {placement && <button type="button" className="btn btn-secondary" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Test the Links'}</button>}
          <div style={{ flex: 1 }} />
          <button type="button" className="btn btn-secondary btn-small" onClick={() => openFileHosts()}>File Hosts</button>
        </div>

        {placement && host && (
          <details className="studio-release" open={Object.keys(results).length > 0}>
            <summary>On the host: {placement.files.length} files</summary>
            <ul className="studio-tree">
              {[...placement.files].sort((a, b) => a.path.localeCompare(b.path)).map(file => {
                const url = publicUrl(host, file.path);
                const result = results[url];
                return (
                  <li key={file.path} data-path={file.path}>
                    <code>{objectKey(host, file.path)}</code>
                    {result && <span className={`studio-status studio-status-${result.status}`} title={result.detail}>{statusText(result)}</span>}
                    {result && result.status !== 'ok' && <span className="studio-muted studio-detail">{result.detail}</span>}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
    </Section>
  );
}
