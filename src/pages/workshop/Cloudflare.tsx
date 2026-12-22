import { useEffect, useState, type ReactNode } from 'react';
import { coverFileName, folderUrl, freeAddress, isDomain, plural, releaseName, songFileName, word, type Release } from './model';
import { EditorButton } from './parts';

interface Props { r: Release; set: (change: Partial<Release>) => void; view: 'place' | 'online'; go: (view: 'place' | 'online') => void; onBack: () => void }

/** One step of the set-up: closed before its turn, ticked after it. */
function Step({ n, now, title, done, children }: { n: number; now: number; title: string; done: string; children: ReactNode }) {
  const state = now > n ? 'done' : now === n ? 'now' : 'later';
  return (
    <li className={`ws-cf ws-cf-${state}`} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="ws-cf-no" aria-hidden="true">{state === 'done' ? '✓' : n + 1}</span>
      <div>
        <h2>{title}</h2>
        {state === 'done' && <p>{done}</p>}
        {state === 'now' && children}
      </div>
    </li>
  );
}

/** Storage that the artist owns at Cloudflare, and that MSP sets up. Everything here is pretend. */
export function Cloudflare({ r, set, view, go, onBack }: Props) {
  return view === 'place' ? <SetUp r={r} set={set} go={go} onBack={onBack} /> : <PutOnline r={r} go={go} />;
}

function SetUp({ r, set, go, onBack }: Omit<Props, 'view'>) {
  const [own, setOwn] = useState(!!r.domain);
  const [tried, setTried] = useState(false);
  const problem = r.setUp < 3 || !own ? undefined
    : !r.domain.trim() ? 'Type your domain, or choose the free address.'
    : !isDomain(r) ? 'This is not a domain. Type it like music.yourname.com.' : undefined;
  const next = () => {
    setTried(true);
    if (problem) document.getElementById('ws-domain')?.focus();
    else go('online');
  };
  const done = (setUp: number) => () => set({ setUp });

  return (
    <>
      <p className="start-lead">Your music stays yours: it goes in storage that belongs to you, at a company named Cloudflare. MSP sets it up for you.</p>
      <div className="start-card ws-need">
        <h2>You need this one time</h2>
        <ul>
          <li><strong>About 10 minutes,</strong> and an email address.</li>
          <li><strong>A payment card.</strong> Cloudflare asks for one. The first 10 GB are free, and that is about 100 albums.</li>
        </ul>
        <p className="start-hint">For your next album, you only drop the songs.</p>
        <p className="ws-other">Do you have a website? <button type="button" className="start-link" onClick={() => set({ home: 'own' })}>Use my own website</button></p>
      </div>
      <ol className="ws-cfs">
        <Step n={0} now={r.setUp} title="Make your Cloudflare account" done="You have an account.">
          <p>Cloudflare opens in a new tab. Make your account there, and confirm the email that you get.</p>
          <div className="ws-row">
            <button type="button" className="btn btn-primary" onClick={done(1)}>Open Cloudflare (pretend)</button>
            <button type="button" className="start-link" onClick={done(1)}>I have an account</button>
          </div>
        </Step>
        <Step n={1} now={r.setUp} title="Turn on storage" done="Your storage is on.">
          <p>MSP opens the right page at Cloudflare. The storage has the name “R2” there. Add your card there, and confirm.</p>
          <button type="button" className="btn btn-primary" onClick={done(2)}>Turn on storage (pretend)</button>
        </Step>
        <Step n={2} now={r.setUp} title="Let MSP set it up" done="MSP may set up your storage.">
          <p>Cloudflare shows you what MSP asks for. It is about this:</p>
          <div className="ws-allow">
            <p><strong>Music Side Project wants to:</strong></p>
            <ul>
              <li>put files in the storage of this account</li>
              <li>give that storage a public address</li>
            </ul>
            <p className="start-hint">MSP does not get your password or your card. You can stop this at any time in Cloudflare, and your music stays online.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={done(3)}>Allow (pretend)</button>
        </Step>
        <Step n={3} now={r.setUp} title="Choose your address" done="">
          <fieldset className="ws-choice">
            <legend className="start-hint">Listeners do not see it. The music apps use it.</legend>
            <label><input type="radio" name="ws-address" checked={!own} onChange={() => { setOwn(false); set({ domain: '' }); }} />
              <span><strong>A free address</strong><code>{freeAddress(r)}</code>Good to start. You can add your own domain later.</span></label>
            <label><input type="radio" name="ws-address" checked={own} onChange={() => setOwn(true)} />
              <span><strong>My own domain</strong>Best for a big audience. The domain must be at Cloudflare.</span></label>
          </fieldset>
          {own && (
            <div className="start-field">
              <label className="start-label" htmlFor="ws-domain">Your domain</label>
              <input id="ws-domain" className="form-input" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="music.yourname.com" value={r.domain}
                aria-invalid={tried && !!problem} onChange={e => set({ domain: e.target.value })} />
              {tried && problem && <p className="start-error">{problem}</p>}
            </div>
          )}
        </Step>
      </ol>
      <div className="start-nav">
        <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
        {r.setUp >= 3 && <button type="button" className="btn btn-primary" onClick={next}>Next: put it online</button>}
      </div>
    </>
  );
}

function PutOnline({ r, go }: Pick<Props, 'r' | 'go'>) {
  const [at, setAt] = useState(-1);
  const [told, setTold] = useState(false);
  const jobs = [
    'Make a place for your music',
    ...r.songs.map(song => `Upload “${song.title}”`),
    'Upload the cover',
    'Write the two files that music apps read',
    'Check that every file plays'
  ];
  const ready = at >= jobs.length;
  useEffect(() => {
    if (at < 0 || ready) return;
    const timer = window.setTimeout(() => setAt(at + 1), 550);
    return () => window.clearTimeout(timer);
  }, [at, ready]);

  // The address in the browser can name this page before the set-up is done.
  if (!folderUrl(r)) {
    return (
      <>
        <p className="start-lead">Your storage is not connected yet.</p>
        <div className="start-nav"><button type="button" className="btn btn-primary" onClick={() => go('place')}>Connect your storage</button></div>
      </>
    );
  }
  return (
    <>
      <p className="start-lead">One button. MSP copies {plural(r.songs.length, 'song')} and the cover from this computer to your storage, and checks them.</p>
      {at < 0
        ? <button type="button" className="btn btn-primary ws-big" onClick={() => setAt(0)}>Put my {word(r)} online (pretend)</button>
        : (
          <ul className="ws-jobs">
            {jobs.map((job, i) => <li key={i} className={i < at ? 'ws-job-done' : i === at ? 'ws-job-now' : undefined}><span aria-hidden="true">{i < at ? '✓' : i === at ? '…' : '○'}</span> {job}</li>)}
          </ul>
        )}
      <div role="status">{at >= 0 && (ready ? <p className="start-ok">Pretend result: your {word(r)} is online, in your own storage.</p> : <p className="start-hint">Keep this page open.</p>)}</div>
      {ready && (
        <>
          <details className="start-details">
            <summary>Show the addresses</summary>
            <ul className="ws-links">
              {r.songs.map((song, i) => <li key={song.id}><code>{folderUrl(r)}/{songFileName(r, i)}</code></li>)}
              <li><code>{folderUrl(r)}/{coverFileName(r)}</code></li>
            </ul>
          </details>
          <h2>Tell the music apps</h2>
          <p>Then your {word(r)} can show in StableKraft, Fountain, V4V Music and other apps.</p>
          <button type="button" className="btn btn-primary" disabled={told} onClick={() => setTold(true)}>Tell the music apps (pretend)</button>
        </>
      )}
      <div role="status">{told && (
        <div className="start-card ws-end">
          <h2>This is the end of the try-out</h2>
          <p>In the real version, “{releaseName(r)}” is now on its way to the apps. Here, nothing was uploaded or sent.</p>
          <p><strong>Your next album:</strong> drop the songs and press one button. There is no set-up again.</p>
        </div>
      )}</div>
      <div className="start-nav">
        <button type="button" className="btn btn-secondary" onClick={() => go('place')}>Back</button>
        <EditorButton r={r} />
      </div>
    </>
  );
}
