import { Fragment, useCallback, useEffect, useState } from 'react';
import { artistPageUrl, type Catalog } from '../../utils/dropCatalog';
import { isFreeAddress } from '../../utils/cloudStorage';
import { isRealTest } from '../../utils/api';
import { isInApps } from '../../utils/inApps';
import { releaseTitle, startFeedUrls } from '../../utils/startFeeds';

/** The one app that says in public that a link with the GUID of an album works (boostmebuddy.com/llms.txt). */
const listenUrl = (guid: string): string => `https://www.boostmebuddy.com/?album=${guid}`;
/** Other web apps that open an album by its GUID (Chad, 2026-12-28; both seen with a real album that day). Fountain, Podtunes and V4V Music have numbers of their own. */
const ALSO = [['OnlyBoosts', 'https://onlyboosts.social/show/'], ['StableKraft', 'https://stablekraft.app/album/']] as const;

function CopyButton({ text, label, about }: { text: string; label: string; about: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <>
      <button type="button" className="btn btn-secondary" aria-label={`${label}: ${about}`}
        onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : label}</button>
      <span role="status" className={copied === false ? 'start-error' : 'start-sr'}>{copied === null ? '' : copied ? 'Copied' : 'Copy it by hand from the address below.'}</span>
    </>
  );
}

/** The link to the album, once the app can open it. */
function ListenButton({ guid, title, primary, tell }: { guid: string; title: string; primary: boolean; tell: (guid: string, found: boolean | null) => void }) {
  const [there, setThere] = useState<boolean | null | 'asking'>('asking');
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let current = true;
    void isInApps(guid).then(found => {
      if (!current) return;
      setThere(found);
      tell(guid, found);
    });
    return () => { current = false; };
  }, [guid, asked, tell]);
  return (
    <span role="status" className="drop-row">
      {there === 'asking' ? <span className="start-hint">MSP checks if the apps have it…</span>
        : there === false ? (
          <>
            <span className="start-hint">Not in the apps yet.</span>
            <button type="button" className="btn btn-secondary" aria-label={`Look again: ${title}`} onClick={() => { setThere('asking'); setAsked(asked + 1); }}>Look again</button>
          </>
        ) : <a className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`} href={listenUrl(guid)} target="_blank" rel="noopener noreferrer" aria-label={`Listen to it: ${title}`}>Listen to it</a>}
    </span>
  );
}

/** Only a backup: MSP opens the music from the storage. */
function SaveCopy({ download }: { download: () => Promise<void> }) {
  const [state, setState] = useState<'busy' | 'failed' | null>(null);
  return (
    <section className="start-card drop-again">
      <h2>Come back at any time</h2>
      <p>Your music is in your storage. When you sign in to Cloudflare here, on any computer or phone, MSP opens it again. Then you can change it or add to it.</p>
      <p>Do you want a backup too? You get one ZIP file with all your music.</p>
      <div className="drop-row">
        <button type="button" className="btn btn-secondary" disabled={state === 'busy'} onClick={() => { setState('busy'); void download().then(() => setState(null), () => setState('failed')); }}>{state === 'busy' ? 'Making your ZIP file…' : 'Download the ZIP file'}</button>
      </div>
      <div role="status">
        {state === 'failed' && <p className="start-error">MSP could not make the ZIP file. Look at your internet connection, and close other programs or tabs. Then try again.</p>}
      </div>
    </section>
  );
}

/** The apps know everything: listen, share, and what comes next. */
export function DoneStep({ catalog, checkAgain, download }: { catalog: Catalog; checkAgain: () => void; download: () => Promise<void> }) {
  /** By release: does the index have it? Nothing before the answer. */
  const [found, setFound] = useState<Partial<Record<string, boolean | null>>>({});
  const tell = useCallback((guid: string, there: boolean | null) => setFound(before => ({ ...before, [guid]: there })), []);
  const answers = catalog.releases.map(draft => found[draft.releaseFeedGuid]);
  /** The index read the files, so nothing blocks it. That is more than any doubt from the send. */
  const there = answers.every(answer => answer === true);
  const sure = there || answers.includes(undefined) || (catalog.told === 'yes' && catalog.releases.every(draft => draft.told.release === 'yes'));
  return (
    <>
      <p className="start-lead">{there ? 'Music apps can now find your music through the Podcast Index. If you changed something, an app can need some time to show it.' : sure ? 'MSP told the music apps. The links below work as soon as the apps have read your files. That can take some time.' : 'MSP told the music apps, but is not sure that they can read your files.'}</p>
      {/* The index has it all: a second send does nothing for the artist. */}
      {there ? null : isRealTest(artistPageUrl(catalog)) ? (
        <div className="start-note">
          <p>Preview: from this test domain, MSP can tell the apps for real. Did you only pretend before? Then send it for real.</p>
          <a className="btn btn-secondary" href="#online" onClick={checkAgain}>Send it for real</a>
        </div>
      ) : <p className="start-note">Preview: MSP told nobody, so the apps will not find this music.</p>}
      {!sure && (
        <div className="start-unsure">
          <p>Look for your music in a music app tomorrow. If it is not there, Cloudflare may block the apps: look for “bot protection” in the settings of your domain. Then check your files again here.</p>
          <button type="button" className="btn btn-primary" onClick={checkAgain}>Check my files again</button>
        </div>
      )}
      <ul className="drop-releases">
        {catalog.releases.map(draft => {
          const title = releaseTitle(draft);
          const url = listenUrl(draft.releaseFeedGuid);
          return (
            <li key={draft.releaseFeedGuid}>
              <div className="drop-release-words"><h2>{title}</h2><p><code>{url}</code></p>
                {found[draft.releaseFeedGuid] === true && <p>See it in other apps too: {ALSO.map(([name, at], i) => <Fragment key={name}>{i > 0 && ' and '}<a href={at + draft.releaseFeedGuid} target="_blank" rel="noopener noreferrer">{name}</a></Fragment>)}</p>}
              </div>
              <div className="drop-row">
                <ListenButton guid={draft.releaseFeedGuid} title={title} primary={sure} tell={tell} />
                <CopyButton text={url} label="Copy the link for your fans" about={title} />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="start-hint">The link for your fans opens in Boost Me Buddy, a decentralized music app in the browser. An app that does not show your music yet can need some time.</p>
      {isFreeAddress(artistPageUrl(catalog)) && <p>Your free address takes one song. For all your music, <a href="#place">connect a domain</a>. Your song then moves there, and you add the rest.</p>}
      <SaveCopy download={download} />
      <details className="start-details">
        <summary>The addresses that the apps use</summary>
        <ul className="drop-plain">
          {catalog.releases.map(draft => <li key={draft.releaseFeedGuid}>{releaseTitle(draft)}: <code>{startFeedUrls(draft).release}</code></li>)}
          <li>Your artist page: <code>{artistPageUrl(catalog)}</code></li>
        </ul>
      </details>
    </>
  );
}
