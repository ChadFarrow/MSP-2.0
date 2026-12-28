import { useEffect, useRef, useState } from 'react';
import type { Catalog } from '../../utils/dropCatalog';
import { isRealTest } from '../../utils/api';
import { announce, checkOnline, pendingFiles } from '../../utils/dropOnline';
import { probeLink } from '../../utils/mediaProbe';
import { isFreeAddress, isOverFreeLimit, SendError, type Sending } from '../../utils/cloudStorage';
import { musicFiles } from '../../utils/dropZip';
import type { Told } from '../../utils/startFeeds';
import type { FileCheck } from '../../utils/startFeedCheck';
import { SendStep, type SendState } from './SendStep';
import type { StorageLink } from './useStorage';

interface OnlineStepProps {
  /** What is in the storage, or what an upload now would put there. */
  catalog: Catalog;
  /** Is exactly this in the storage? */
  taken: boolean;
  /** Preview branch only: something is not filled in, so the addresses are examples and nothing may ask for them. */
  look: boolean;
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
  other: 'has the same address as another release that is in your storage. MSP sent nothing, so that nothing is lost. Take it out of your music, and add it again: it then gets a new address.',
  unread: 'has a file for the apps in your storage that MSP cannot read. MSP sent nothing, so that nothing is lost. Correct the file, or delete it on the Cloudflare website. Then send your music again.',
  gone: 'is not in your storage any more. Go to your songs, take it out, and add it again from your computer. Then send your music again.',
  address: 'Cloudflare did not make your address yet. Wait some minutes, then send your music again.',
  connect: 'Your sign-in is too old. Sign in to Cloudflare again, then send your music. MSP does not send again what is there already.',
  stopped: 'MSP sent nothing. Your storage stays as it is.',
  upload: 'The upload stopped. Look at your internet connection, then send your music again. MSP does not send again what is there already.'
};

/** MSP put the files there itself, so the artist has no file to upload and no folder to look at. */
const NOT_THERE = 'This file is not in your storage, or it is an older one. Wait a minute, then check again. If this stays, send your music again.';

/** The checks and the answer are about one version of the files. */
const versionOf = (files: ReturnType<typeof pendingFiles>): string => files.map(({ url, draft }) => `${url} ${draft.changedAt}`).join(' ');

/** Send the music to the storage, check it there, tell the apps. */
export function OnlineStep({ catalog, taken, look, download, link, kept, auto, onAuto, send, setTold }: OnlineStepProps) {
  const files = pendingFiles(catalog);
  const { releases } = catalog;
  const { folderUrl } = releases[0];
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
  /** The apps know the test song at its free address, which leads to the domain now. */
  const moved = files.some(({ was }) => was);
  const unread = files.filter(({ url }) => checks[url]?.state === 'unread').map(({ url }) => url);
  const wrong = results.filter(state => state === 'wrong').length;
  const nothing = wrong === files.length && busy !== 'check';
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
      const about = error instanceof SendError ? error.song : '';
      setSendProblem(about ? `${about.charAt(0).toUpperCase()}${about.slice(1)} ${SEND_PROBLEMS[why]}` : SEND_PROBLEMS[why]);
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
    if (about === catalog && !online) {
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
      <SendStep address={folderUrl} link={link} kept={kept} sending={sending} sent={taken} disabled={busy !== null || look} problem={(look ? 'Preview: the artist name, a title or the art is missing, so MSP cannot send this. Fill it in on the page “Your songs”.' : '') || sendProblem || link.problem || (zipFailed ? 'MSP could not make the ZIP file. Look at your internet connection, and close other programs or tabs. Then try again.' : '')}
        tooMany={tooMany} send={() => void sendAll()} copy={() => void save()} copyBusy={busy === 'zip'} />
      <li>
        <h2>Let MSP check it</h2>
        <button type="button" className={`btn ${taken && !online ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void check()}>
          {busy === 'check' ? `Checking ${done} of ${files.length}…` : done ? 'Check again' : 'Check my files'}
        </button>
        {!taken && <p className="start-hint">MSP does this by itself after it sent your music.</p>}
        <div role="status">
          {done === files.length && busy !== 'check' && (
            <p className={wrong ? 'start-error' : unread.length ? 'start-note' : 'start-ok'}>{nothing ? `MSP does not find your files at ${folderUrl} yet. Wait a minute, then check again.` : wrong ? `${wrong} of ${files.length} files are not right yet.` : unread.length ? 'MSP could not read every file.' : 'Everything is online.'}</p>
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
                      {result && result.state !== 'ok' && <p>{result.state === 'wrong' ? NOT_THERE : result.message}</p>}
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
        <p>Your music is then on its way to Boost Me Buddy, Fountain, Podtunes, StableKraft, V4V Music and other apps.</p>
        <button type="button" className={`btn ${online ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void tell()}>
          {busy === 'tell' ? 'Telling the music apps…' : online && (unread.length || said?.force) ? `Tell the music apps anyway (${really})` : `Tell the music apps (${really})`}
        </button>
        {!online ? <p className="start-hint">You can do this when your files are online and right.</p>
            : free ? <p className="start-hint">This works with your free address too. When you connect a domain later, your song moves there.</p>
              : moved && <p className="start-hint">The apps know your test song at its free address. MSP tells them that it is on your domain now.</p>}
        {said && <p className="start-error" role="alert">{said.message}</p>}
      </li>
    </ol>
  );
}
