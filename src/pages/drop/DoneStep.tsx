import { useCallback, useEffect, useState } from 'react';
import { artistPageUrl, type Catalog } from '../../utils/dropCatalog';
import { isFreeAddress } from '../../utils/cloudStorage';
import { isRealTest } from '../../utils/api';
import { isInApps } from '../../utils/inApps';
import { releaseTitle, startFeedUrls } from '../../utils/startFeeds';

/** The one app that says in public that a link with the GUID of an album works (boostmebuddy.com/llms.txt). */
const listenUrl = (guid: string): string => `https://www.boostmebuddy.com/?album=${guid}`;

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

/** The apps know everything: listen, share, and what comes next. */
export function DoneStep({ catalog, checkAgain }: { catalog: Catalog; checkAgain: () => void }) {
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
      {isRealTest(artistPageUrl(catalog)) ? (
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
              <div className="drop-release-words"><h2>{title}</h2><p><code>{url}</code></p></div>
              <div className="drop-row">
                <ListenButton guid={draft.releaseFeedGuid} title={title} primary={sure} tell={tell} />
                <CopyButton text={url} label="Copy the link for your fans" about={title} />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="start-hint">The links open in Boost Me Buddy, a decentralized music app in the browser.</p>
      {isFreeAddress(artistPageUrl(catalog)) && <p>Your free address takes one song. For all your music, <a href="#place">connect a domain</a>. Your song then moves there, and you add the rest.</p>}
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
