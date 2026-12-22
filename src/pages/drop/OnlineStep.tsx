import { useRef, useState } from 'react';
import { announce, checkOnline, onlineFiles } from '../../utils/dropOnline';
import { MUSIC_FOLDER } from '../../utils/dropRelease';
import { probeLink } from '../../utils/mediaProbe';
import { startFeedUrls, startFileNames, type StartDraft } from '../../utils/startFeeds';
import type { FileCheck, StartFile } from '../../utils/startFeedCheck';
import { megabytes } from './words';

interface OnlineStepProps {
  /** The downloaded draft, or what a download now would make. */
  draft: StartDraft;
  /** Is the ZIP of exactly this draft downloaded? */
  taken: boolean;
  /** Null after a reload: the songs are not kept in the browser. */
  download: (() => Promise<void>) | null;
  setTold: (draft: StartDraft, told: StartDraft['told']) => void;
}

const MARKS = { ok: '✓', wrong: '✕', unread: '?' } as const;
const SAYS = { ok: 'Online', wrong: 'Not right', unread: 'Not sure' } as const;

/** Page 3: download the folder, upload it, check it, tell the apps. */
export function OnlineStep({ draft, taken, download, setTold }: OnlineStepProps) {
  const files = onlineFiles(draft);
  const feeds = startFeedUrls(draft);
  // The checks and the answer are about one version of the files.
  const version = `${draft.changedAt} ${draft.folderUrl}`;
  const latest = useRef(0);
  const [found, setFound] = useState<{ version: string; checks: Record<string, FileCheck> }>({ version: '', checks: {} });
  const [busy, setBusy] = useState<'zip' | 'check' | 'tell' | null>(null);
  const [zipFailed, setZipFailed] = useState(false);
  const [answer, setAnswer] = useState<{ version: string; force: StartFile | null; message: string } | null>(null);
  const checks = taken && found.version === version ? found.checks : {};
  const said = taken && answer?.version === version ? answer : null;
  const results = files.map(({ url }) => checks[url]?.state);
  const done = results.filter(Boolean).length;
  const canTell = busy !== 'check' && results.every(state => state === 'ok' || state === 'unread');
  const unread = (['release', 'artist'] as const).filter(which => checks[feeds[which]]?.state === 'unread');
  const wrong = results.filter(state => state === 'wrong').length;
  const nothing = wrong === files.length && busy !== 'check';
  const size = draft.songs.reduce((sum, song) => sum + (Number(song.fileSize) || 0), 0);

  const save = async () => {
    setBusy('zip');
    setZipFailed(false);
    try {
      await download?.();
    } catch {
      setZipFailed(true);
    }
    setBusy(null);
  };
  const check = async () => {
    const run = ++latest.current;
    setBusy('check');
    setAnswer(null);
    setFound({ version, checks: {} });
    await checkOnline(draft, (url, result) => {
      if (run === latest.current) setFound(now => ({ version, checks: { ...now.checks, [url]: result } }));
    }, { probe: probeLink });
    setBusy(null);
  };
  const tell = async () => {
    setBusy('tell');
    setAnswer(null);
    const { told, problem } = await announce(draft, unread, said?.force ?? null);
    if (problem) setAnswer({ version, force: problem.canForce ? problem.which : null, message: problem.message });
    setBusy(null);
    setTold(draft, told);
  };

  return (
    <ol className="drop-do">
      <li>
        <h2>Download your folder</h2>
        {download ? (
          <>
            <p>One ZIP file with your songs, your cover and two small files that the apps read. About {megabytes(size)}.</p>
            <button type="button" className={`btn ${taken ? 'btn-secondary' : 'btn-primary'}`} disabled={busy !== null} onClick={() => void save()}>
              {busy === 'zip' ? 'Making your folder…' : taken ? 'Download it again' : `Download ${startFileNames(draft).release.replace(/\.xml$/, '.zip')}`}
            </button>
            {taken && <p className="start-ok" role="status">✓ The ZIP file is in your downloads.</p>}
            {!taken && draft.releaseFile && <p className="start-note">You changed something after your last download. Download the folder again, and upload it over the old one.</p>}
            {zipFailed && <p className="start-error" role="alert">MSP could not make the folder. Close other programs or tabs, then try again.</p>}
          </>
        ) : <p className="start-ok">✓ You did this. Do you need it again? <a href="#songs">Drop your songs again</a>. MSP knows them.</p>}
      </li>
      <li>
        <h2>Open the ZIP file, and upload the folder <code>{MUSIC_FOLDER}</code> to your website</h2>
        <p>Then its address is <code>{draft.folderUrl}</code></p>
        <p className="start-hint">Upload the whole folder, and keep every name as it is. Most websites have a file manager for this.</p>
      </li>
      <li>
        <h2>Let MSP check it</h2>
        <button type="button" className={`btn ${taken && !canTell ? 'btn-primary' : 'btn-secondary'}`} disabled={!taken || busy !== null} onClick={() => void check()}>
          {busy === 'check' ? `Checking ${done} of ${files.length}…` : done ? 'Check again' : 'Check my files'}
        </button>
        {taken && !canTell && (
          <p className="start-hint">Preview only: you do not have to upload anything. <button type="button" className="start-link" disabled={busy !== null}
            onClick={() => setFound({ version, checks: Object.fromEntries(files.map(({ url }) => [url, { state: 'ok' as const }])) })}>Act as if everything is online</button></p>
        )}
        {!taken && <p className="start-hint">First download and upload your folder.</p>}
        <div role="status">
          {done === files.length && busy !== 'check' && (
            <p className={wrong ? 'start-error' : results.includes('unread') ? 'start-note' : 'start-ok'}>{nothing ? `MSP finds none of your files. Is the folder at ${draft.folderUrl}? Open the address of one file to see: ${files[0].url}` : wrong ? `${wrong} of ${files.length} files are not right yet.` : results.includes('unread') ? 'MSP could not read every file.' : 'Everything is online.'}</p>
          )}
        </div>
        {done > 0 && !nothing && (
          <ul className="drop-checks">
            {files.map(({ url, label }) => {
              const result = checks[url];
              return (
                <li key={url} className={result && `drop-check-${result.state}`}>
                  <span aria-hidden="true">{result ? MARKS[result.state] : '…'}</span>
                  <div>
                    <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
                    {result && <span className="start-sr">: {SAYS[result.state]}</span>}
                    {result && result.state !== 'ok' && <p>{result.message}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </li>
      <li>
        <h2>Tell the music apps</h2>
        <p>Your {draft.kind} is then on its way to StableKraft, Fountain, V4V Music and other apps.</p>
        <button type="button" className={`btn ${canTell ? 'btn-primary' : 'btn-secondary'}`} disabled={!canTell || busy !== null} onClick={() => void tell()}>
          {busy === 'tell' ? 'Telling the music apps…' : canTell && (results.includes('unread') || said?.force) ? 'Tell the music apps anyway (pretend)' : 'Tell the music apps (pretend)'}
        </button>
        {!canTell && <p className="start-hint">You can do this when your files are online and right.</p>}
        {said && <p className="start-error" role="alert">{said.message}</p>}
      </li>
    </ol>
  );
}
