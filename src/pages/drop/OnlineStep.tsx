import { useEffect, useRef, useState } from 'react';
import { zipName, type Catalog } from '../../utils/dropCatalog';
import { isRealTest } from '../../utils/api';
import { announce, checkOnline, pendingFiles } from '../../utils/dropOnline';
import { MUSIC_FOLDER, releaseFolder } from '../../utils/dropRelease';
import { probeLink } from '../../utils/mediaProbe';
import { isDirect, isFreeAddress, isOverFreeLimit, SendError, type Sending } from '../../utils/cloudStorage';
import { musicFiles } from '../../utils/dropZip';
import { startFileNames, type Told } from '../../utils/startFeeds';
import type { FileCheck } from '../../utils/startFeedCheck';
import { SendStep, type SendState } from './SendStep';
import type { StorageLink } from './useStorage';
import { megabytes, PERMISSION } from './words';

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
  link: StorageLink;
  /** Does this browser keep the music? */
  kept: boolean;
  /** The artist said yes to all the steps: they run by themselves. A problem stops them, and the page shows it. */
  auto: boolean;
  /** They run now: not a second time without a new yes. */
  onAuto: () => void;
  /** Puts everything in the artist's storage, and answers with what is there now. */
  send: (onStart: (files: ReturnType<typeof musicFiles>) => void, onChange: (now: Sending) => void) => Promise<Catalog>;
  setTold: (catalog: Catalog, told: Record<string, Told>) => void;
}

const MARKS = { ok: '✓', wrong: '✕', unread: '?' } as const;
const SAYS = { ok: 'Online', wrong: 'Not right', unread: 'Not sure' } as const;

const SEND_PROBLEMS: Record<SendError['why'], string> = {
  address: 'Cloudflare did not make your address yet. Wait some minutes, then send your music again.',
  connect: 'Your sign-in is too old. Sign in to Cloudflare again, then send your music. MSP does not send again what is there already.',
  upload: 'The upload stopped. Look at your internet connection, then send your music again. MSP does not send again what is there already.'
};

/** MSP put the files there itself, so the artist has no file to upload and no folder to look at. */
const NOT_THERE = 'This file is not in your storage, or it is an older one. Wait a minute, then check again. If this stays, send your music again.';

/** The checks and the answer are about one version of the files. */
const versionOf = (files: ReturnType<typeof pendingFiles>): string => files.map(({ url, draft }) => `${url} ${draft.changedAt}`).join(' ');

/** Bring the folder online (MSP sends it, or the artist uploads the ZIP), check it, tell the apps. */
export function OnlineStep({ catalog, taken, look, before, download, link, kept, auto, onAuto, send, setTold }: OnlineStepProps) {
  const files = pendingFiles(catalog);
  const { releases } = catalog;
  const { folderUrl } = releases[0];
  const direct = isDirect(folderUrl, catalog.cloud);
  const free = isFreeAddress(folderUrl);
  /** Preview branch only. */
  const really = isRealTest(`${folderUrl}/`) && !look ? 'for real' : 'pretend';
  const tooMany = !isOverFreeLimit(folderUrl, releases.flatMap(draft => draft.songs).length) ? null : releases.length > 1 ? '#music' : `#songs/${releases[0].releaseFeedGuid}`;
  const version = versionOf(files);
  const latest = useRef(0);
  const [found, setFound] = useState<{ version: string; checks: Record<string, FileCheck> }>({ version: '', checks: {} });
  const [busy, setBusy] = useState<'zip' | 'send' | 'check' | 'tell' | null>(null);
  const [sending, setSending] = useState<SendState | null>(null);
  const [sendProblem, setSendProblem] = useState('');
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
  /** The apps know the test song at its free address, which leads to the domain now. */
  const moved = files.some(({ was }) => was);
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
  /** `about`: what is online now. After sending, the page itself shows it only a moment later. */
  const check = async (about = catalog): Promise<boolean> => {
    if (about === catalog && (!taken || look)) {
      actAsIf();
      return true;
    }
    const run = ++latest.current;
    const these = pendingFiles(about);
    const its = versionOf(these);
    setBusy('check');
    setAnswer(null);
    setFound({ version: its, checks: {} });
    const states: Record<string, FileCheck['state']> = {};
    await checkOnline(these, (url, result) => {
      states[url] = result.state;
      if (run === latest.current) setFound(now => ({ version: its, checks: { ...now.checks, [url]: result } }));
    }, { probe: probeLink });
    setBusy(null);
    return run === latest.current && these.every(({ url }) => states[url] === 'ok');
  };
  /** What is in the storage now, when every file there is right. */
  const sendAll = async (): Promise<Catalog | null> => {
    setBusy('send');
    setSendProblem('');
    let there: Catalog | null = null;
    try {
      let list: SendState['files'] = [];
      there = await send(all => { list = all.map(({ label, file }) => ({ label, size: file.size })); }, now => setSending({ ...now, files: list }));
    } catch (error) {
      const why = error instanceof SendError ? error.why : 'upload';
      if (why === 'connect') link.drop();
      setSendProblem(SEND_PROBLEMS[why]);
    }
    setSending(null);
    setBusy(null);
    return there && (await check(there)) ? there : null;
  };
  useEffect(() => {
    if (busy !== 'send') return;
    const stop = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [busy]);
  /** `about`: what was sent and checked a moment ago, when the steps run by themselves. */
  const tell = async (about = catalog) => {
    if (about === catalog && !canTell) {
      window.location.hash = 'done';
      return;
    }
    const these = about === catalog ? files : pendingFiles(about);
    setBusy('tell');
    setAnswer(null);
    const { told, problem } = await announce(these, about === catalog ? unread : [], about === catalog ? said?.force ?? null : null);
    if (problem) setAnswer({ version: versionOf(these), force: problem.canForce ? problem.url : null, message: problem.message });
    setBusy(null);
    setTold(about, told);
  };
  const begun = useRef(false);
  useEffect(() => {
    if (!auto || begun.current) return;
    begun.current = true;
    onAuto();
    void sendAll().then(there => (there ? tell(there) : undefined));
    // Once, for one yes: a new yes opens this page again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  return (
    <ol className="drop-do">
      {direct ? (
        <SendStep address={folderUrl} link={link} kept={kept} sending={sending} sent={taken} disabled={busy !== null || look} problem={(look ? 'Preview: the artist name, a title or the art is missing, so MSP cannot send this. Fill it in on the page “Your songs”.' : '') || sendProblem || link.problem || (zipFailed ? 'MSP could not make the ZIP file. Close other programs or tabs, then try again.' : '')}
          tooMany={tooMany} send={() => void sendAll()} copy={() => void save()} copyBusy={busy === 'zip'} />
      ) : <><li>
        <h2>Download your music</h2>
        <p>One ZIP file with {releases.length === 1 ? 'your songs, your art' : `your ${releases.length} releases`} and the small files that the apps read. About {megabytes(size)}. Keep it: MSP opens it again when you want to change or add something.</p>
        <p className="start-hint">{PERMISSION}</p>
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
              {changed.map(({ releaseFile }) => <li key={releaseFile}>the folder <code>{releaseFolder(releaseFile)}</code>{!releaseFile.includes('/') && <> and the file <code>{releaseFile}</code></>}</li>)}
              <li>the file <code>{startFileNames(releases[0]).artist}</code></li>
            </ul>
          </details>
        )}
      </li></>}
      <li>
        <h2>Let MSP check it</h2>
        <button type="button" className={`btn ${taken && !online ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void check()}>
          {busy === 'check' ? `Checking ${done} of ${files.length}…` : done ? 'Check again' : 'Check my files'}
        </button>
        {taken && !canTell && !direct && (
          <p className="start-hint">Preview only: you do not have to upload anything. <button type="button" className="start-link" disabled={busy !== null}
            onClick={actAsIf}>Act as if everything is online</button></p>
        )}
        {!taken && <p className="start-hint">{direct ? 'MSP does this by itself after it sent your music.' : 'First download and upload your music.'}</p>}
        <div role="status">
          {done === files.length && busy !== 'check' && (
            <p className={wrong ? 'start-error' : unread.length ? 'start-note' : 'start-ok'}>{nothing && direct ? `MSP does not find your files at ${folderUrl} yet. Wait a minute, then check again.` : nothing && started ? `Your new files are not at ${folderUrl} yet. Upload them, then check again.` : nothing ? `MSP finds none of your files. Is the folder at ${folderUrl}? Open the address of one file to see: ${files[0].url}` : wrong ? `${wrong} of ${files.length} files are not right yet.` : unread.length ? 'MSP could not read every file.' : 'Everything is online.'}</p>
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
                      {result && result.state !== 'ok' && <p>{direct && result.state === 'wrong' ? NOT_THERE : result.message}</p>}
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
        <p>Your music is then on its way to Boost Me Bitch, Fountain, Podtunes, StableKraft, V4V Music and other apps.</p>
        <button type="button" className={`btn ${canTell ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void tell()}>
          {busy === 'tell' ? 'Telling the music apps…' : canTell && (unread.length || said?.force) ? `Tell the music apps anyway (${really})` : `Tell the music apps (${really})`}
        </button>
        {!canTell ? <p className="start-hint">You can do this when your files are online and right.</p>
            : free ? <p className="start-hint">This works with your free address too. When you connect a domain later, your song moves there.</p>
              : moved && <p className="start-hint">The apps know your test song at its free address. MSP tells them that it is on your domain now.</p>}
        {said && <p className="start-error" role="alert">{said.message}</p>}
      </li>
    </ol>
  );
}
