import { useRef, useState } from 'react';
import { zipName, type Catalog } from '../../utils/dropCatalog';
import { announce, checkOnline, pendingFiles } from '../../utils/dropOnline';
import { MUSIC_FOLDER } from '../../utils/dropRelease';
import { probeLink } from '../../utils/mediaProbe';
import { startFileNames, type Told } from '../../utils/startFeeds';
import type { FileCheck } from '../../utils/startFeedCheck';
import { megabytes } from './words';

interface OnlineStepProps {
  /** The last download, or what a download now would make. */
  catalog: Catalog;
  /** Is the ZIP of exactly this downloaded? */
  taken: boolean;
  /** Preview branch only: something is not filled in, so the addresses are examples and nothing may ask for them. */
  look: boolean;
  /** Was there a download before this one? */
  before: boolean;
  download: () => Promise<void>;
  setTold: (catalog: Catalog, told: Record<string, Told>) => void;
}

const MARKS = { ok: '✓', wrong: '✕', unread: '?' } as const;
const SAYS = { ok: 'Online', wrong: 'Not right', unread: 'Not sure' } as const;

/** Download the folder, upload it, check it, tell the apps. */
export function OnlineStep({ catalog, taken, look, before, download, setTold }: OnlineStepProps) {
  const files = pendingFiles(catalog);
  const { releases } = catalog;
  const { folderUrl } = releases[0];
  // The checks and the answer are about one version of the files.
  const version = files.map(({ url, draft }) => `${url} ${draft.changedAt}`).join(' ');
  const latest = useRef(0);
  const [found, setFound] = useState<{ version: string; checks: Record<string, FileCheck> }>({ version: '', checks: {} });
  const [busy, setBusy] = useState<'zip' | 'check' | 'tell' | null>(null);
  const [zipFailed, setZipFailed] = useState(false);
  const [answer, setAnswer] = useState<{ version: string; force: string | null; message: string } | null>(null);
  // Preview branch only: the buttons work in any order.
  const checks = found.version === version ? found.checks : {};
  const said = taken && answer?.version === version ? answer : null;
  const results = files.map(({ url }) => checks[url]?.state);
  const done = results.filter(Boolean).length;
  const online = busy !== 'check' && results.every(state => state === 'ok' || state === 'unread');
  // Preview branch only: also for the sample songs, because nobody is told.
  const canTell = online;
  const unread = files.filter(({ url }) => checks[url]?.state === 'unread').map(({ url }) => url);
  const wrong = results.filter(state => state === 'wrong').length;
  const nothing = wrong === files.length && busy !== 'check';
  const size = releases.flatMap(draft => draft.songs).reduce((sum, song) => sum + (Number(song.fileSize) || 0), 0);
  const changed = releases.filter(draft => draft.told.release === 'no');
  /** Is something of this folder online already? */
  const started = changed.length < releases.length || catalog.told !== 'no';
  const groups = [...new Set(files.map(({ group }) => group))];

  const save = async () => {
    setBusy('zip');
    setZipFailed(false);
    try {
      await download();
    } catch {
      setZipFailed(true);
    }
    setBusy(null);
  };
  const actAsIf = () => setFound({ version, checks: Object.fromEntries(files.map(({ url }) => [url, { state: 'ok' as const }])) });
  const check = async () => {
    if (!taken || look) {
      actAsIf();
      return;
    }
    const run = ++latest.current;
    setBusy('check');
    setAnswer(null);
    setFound({ version, checks: {} });
    await checkOnline(files, (url, result) => {
      if (run === latest.current) setFound(now => ({ version, checks: { ...now.checks, [url]: result } }));
    }, { probe: probeLink });
    setBusy(null);
  };
  const tell = async () => {
    if (!canTell) {
      window.location.hash = 'done';
      return;
    }
    setBusy('tell');
    setAnswer(null);
    const { told, problem } = await announce(files, unread, said?.force ?? null);
    if (problem) setAnswer({ version, force: problem.canForce ? problem.url : null, message: problem.message });
    setBusy(null);
    setTold(catalog, told);
  };

  return (
    <ol className="drop-do">
      <li>
        <h2>Download your music</h2>
        <p>One ZIP file with {releases.length === 1 ? 'your songs, your cover' : `your ${releases.length} releases`} and the small files that the apps read. About {megabytes(size)}. Keep it: MSP opens it again when you want to change or add something.</p>
        <button type="button" className={`btn ${taken ? 'btn-secondary' : 'btn-primary'}`} disabled={busy !== null} onClick={() => void save()}>
          {busy === 'zip' ? 'Making your ZIP file…' : taken ? 'Download it again' : `Download ${zipName(catalog)}`}
        </button>
        {taken && <p className="start-ok" role="status">✓ You have the newest ZIP file.</p>}
        {!taken && before && <p className="start-note">You changed something after your last download. Download the ZIP file again.</p>}
        {zipFailed && <p className="start-error" role="alert">MSP could not make the ZIP file. Close other programs or tabs, then try again.</p>}
      </li>
      <li>
        <h2>Open the ZIP file, and upload the folder <code>{MUSIC_FOLDER}</code> to your website</h2>
        <p>Then its address is <code>{folderUrl}</code>. <a href="#place">Another address?</a></p>
        <p className="start-hint">Upload the whole folder{started ? ' over the old one' : ''}, and keep every name as it is. Most websites have a file manager for this.</p>
        {before && started && (
          <details className="drop-less">
            <summary>Is the rest online already? Then upload only these</summary>
            <ul>
              {changed.map(({ releaseFile }) => <li key={releaseFile}>the folder <code>{releaseFile.replace(/\.xml$/, '')}</code> and the file <code>{releaseFile}</code></li>)}
              <li>the file <code>{startFileNames(releases[0]).artist}</code></li>
            </ul>
          </details>
        )}
      </li>
      <li>
        <h2>Let MSP check it</h2>
        <button type="button" className={`btn ${taken && !online ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void check()}>
          {busy === 'check' ? `Checking ${done} of ${files.length}…` : done ? 'Check again' : 'Check my files'}
        </button>
        {taken && !canTell && (
          <p className="start-hint">Preview only: you do not have to upload anything. <button type="button" className="start-link" disabled={busy !== null}
            onClick={actAsIf}>Act as if everything is online</button></p>
        )}
        {!taken && <p className="start-hint">First download and upload your music.</p>}
        <div role="status">
          {done === files.length && busy !== 'check' && (
            <p className={wrong ? 'start-error' : unread.length ? 'start-note' : 'start-ok'}>{nothing && started ? `Your new files are not at ${folderUrl} yet. Upload them, then check again.` : nothing ? `MSP finds none of your files. Is the folder at ${folderUrl}? Open the address of one file to see: ${files[0].url}` : wrong ? `${wrong} of ${files.length} files are not right yet.` : unread.length ? 'MSP could not read every file.' : 'Everything is online.'}</p>
          )}
        </div>
        {done > 0 && !nothing && groups.map(group => (
          <div key={group}>
            {groups.length > 2 && group && <h3>{group}</h3>}
            <ul className="drop-checks">
              {files.filter(file => file.group === group).map(({ url, label }) => {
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
          </div>
        ))}
      </li>
      <li>
        <h2>Tell the music apps</h2>
        <p>Your music is then on its way to StableKraft, Fountain, V4V Music and other apps.</p>
        <button type="button" className={`btn ${canTell ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void tell()}>
          {busy === 'tell' ? 'Telling the music apps…' : canTell && (unread.length || said?.force) ? 'Tell the music apps anyway (pretend)' : 'Tell the music apps (pretend)'}
        </button>
        {!canTell && <p className="start-hint">You can do this when your files are online and right.</p>}
        {said && <p className="start-error" role="alert">{said.message}</p>}
      </li>
    </ol>
  );
}
