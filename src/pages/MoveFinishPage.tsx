import { useEffect, useRef, useState } from 'react';
import type { Album } from '../types/feed';
import { generateRssFeed, downloadXml, copyToClipboard } from '../utils/xmlGenerator';
import { fetchFeedFromUrl } from '../utils/xmlParser';
import { getFeedUrlError, normalizeFeedUrl } from '../utils/urlValidation';
import { checkNewFeedXml, moveOldHostMessage, mediaTargets, summarizeMedia, mediaLines, type NewFeedCheck } from '../utils/moveFinish';
import { runLinkCheck, type LinkResult, type LinkTarget } from '../utils/linkCheck';
import { probeLink } from '../utils/mediaProbe';
import { isHostAddress, type MoveHost } from '../utils/moveTour';
import './move.css';

const mspLogo = '/msp-logo-192.png';

type Result =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; url: string; check: NewFeedCheck; onOldHost: boolean };

/**
 * The page after Finished in the move tour. Like the first page: the editor is gone and there are a few short
 * steps. The tour only makes the new feed. The artist hosts the XML, the audio and the art, so this page
 * helps with that and then, later, tells Podcast Index. First pass (Chad, 2026-12-06): step 3, Podcast Index
 * and podping, is shown but switched off, and nothing here sends a write.
 */
export function MoveFinishPage({ album, oldUrl, host, onBack }: { album: Album; oldUrl: string; host: MoveHost | null; onBack: () => void }) {
  const [url, setUrl] = useState('');
  const [result, setResult] = useState<Result>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);
  // The audio and art of the feed found at the new address, loaded the way the editor's previews load them.
  const [media, setMedia] = useState<{ targets: LinkTarget[]; links: Record<string, LinkResult> } | null>(null);
  const mediaRun = useRef<AbortController | null>(null);
  useEffect(() => () => mediaRun.current?.abort(), []);

  const startMedia = (targets: LinkTarget[]) => {
    mediaRun.current?.abort();
    const run = new AbortController();
    mediaRun.current = run;
    setMedia({ targets, links: {} });
    void runLinkCheck(targets, {
      probe: probeLink,
      signal: run.signal,
      onResult: (url, result) => setMedia(m => (m && mediaRun.current === run ? { ...m, links: { ...m.links, [url]: result } } : m))
    });
  };

  const download = () => {
    const xml = generateRssFeed({ ...album, lastBuildDate: new Date().toUTCString() });
    const filename = `${album.title || 'feed'}.xml`.replace(/[^a-z0-9.-]/gi, '_');
    downloadXml(xml, filename);
  };

  const urlError = url.trim() ? getFeedUrlError(url) : null;

  const check = async () => {
    const address = normalizeFeedUrl(url);
    if (address === normalizeFeedUrl(oldUrl)) {
      setResult({ kind: 'error', message: 'This is your old address. Enter the address where you put the new feed.' });
      return;
    }
    mediaRun.current?.abort();
    setMedia(null);
    setResult({ kind: 'checking' });
    try {
      // A read-only GET of the address that the artist typed. Nothing is sent to MSP, Podcast Index or the host.
      const xml = await fetchFeedFromUrl(address);
      const found = checkNewFeedXml(xml, album.podcastGuid);
      setResult({ kind: 'done', url: address, check: found, onOldHost: !!host && isHostAddress(address, host) });
      if (found.album) startMedia(mediaTargets(found.album));
    } catch (err) {
      setResult({ kind: 'error', message: err instanceof Error ? err.message : 'The address could not be loaded.' });
    }
  };

  const done = result.kind === 'done' ? result : null;
  const mediaSummary = media ? summarizeMedia(media.targets, media.links) : null;
  const allGreen = !!done && done.check.isFeed && done.check.guidMatches && !done.onOldHost && !!mediaSummary?.allOk;
  const newUrl = done ? done.url : '';
  const copyMessage = async () => {
    await copyToClipboard(moveOldHostMessage({ title: album.title, guid: album.podcastGuid, oldUrl, newUrl, hostLabel: host?.label ?? null }));
    setCopied(true);
  };

  return (
    <div className="move-page">
      <header className="move-header">
        <img src={mspLogo} alt="" className="move-logo" width={40} height={40} />
        <h1>Publish your feed</h1>
      </header>
      <main className="move-main">
        <p className="move-lead">
          Your new feed is ready. Now you put it online yourself: upload the feed file, the audio and the cover art
          to your own host.
        </p>

        <section className="move-step" aria-labelledby="move-step-1">
          <h2 id="move-step-1" className="move-step-title">1. Download your feed</h2>
          <p>Then upload the file, the audio and the cover art to your host, at the addresses that are in the feed.</p>
          <button type="button" className="btn btn-primary" onClick={download}>Download XML</button>
        </section>

        <section className="move-step" aria-labelledby="move-step-2">
          <h2 id="move-step-2" className="move-step-title">2. Where did you put it?</h2>
          <label className="move-label" htmlFor="move-new-url">Address of your new feed</label>
          <div className="move-step-inputs">
            <input
              id="move-new-url"
              className="form-input move-input"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://example.com/feed.xml"
              value={url}
              onChange={e => { setUrl(normalizeFeedUrl(e.target.value)); mediaRun.current?.abort(); setMedia(null); setResult({ kind: 'idle' }); setCopied(false); }}
            />
            <button type="button" className="btn btn-secondary" disabled={!url.trim() || !!urlError || result.kind === 'checking'} onClick={check}>
              {result.kind === 'checking' ? 'Checking…' : 'Check'}
            </button>
          </div>
          {urlError && <p className="move-status move-error" role="alert">{urlError}</p>}
          <div aria-live="polite">
            {result.kind === 'error' && <p className="move-status move-error">{result.message}</p>}
            {done && (
              <ul className="move-results-list">
                <li className={done.check.isFeed ? 'move-ok' : 'move-bad'}>
                  {done.check.isFeed ? '✓ The address loads and is a feed' : '✗ The address loads, but it is not a feed'}
                </li>
                {done.check.isFeed && (
                  <li className={done.check.guidMatches ? 'move-ok' : 'move-bad'}>
                    {done.check.guidMatches
                      ? '✓ It has your feed GUID'
                      : done.check.guid
                        ? `✗ It has a different feed GUID (${done.check.guid}). It must be ${album.podcastGuid}.`
                        : `✗ It has no feed GUID. It must be ${album.podcastGuid}.`}
                  </li>
                )}
                {mediaSummary && mediaLines(mediaSummary).map(line => (
                  <li key={line.key} className={line.className}>{line.text}</li>
                ))}
                {host && (
                  <li className={done.onOldHost ? 'move-bad' : 'move-ok'}>
                    {done.onOldHost ? `✗ This address is still on ${host.label}` : `✓ This address is not on ${host.label}`}
                  </li>
                )}
              </ul>
            )}
          </div>
        </section>

        <section className="move-step move-step-off" aria-labelledby="move-step-3">
          <h2 id="move-step-3" className="move-step-title">3. Tell Podcast Index</h2>
          <p>
            This step is not switched on yet. When it is, it needs every check in step 2 to be green
            {allGreen ? ' (they are)' : ''}.
          </p>
          <div className="move-step-inputs">
            <button type="button" className="btn btn-secondary" disabled>Submit to Podcast Index</button>
            <button type="button" className="btn btn-secondary" disabled>Send podping</button>
          </div>
        </section>

        <section className="move-step" aria-labelledby="move-step-4">
          <h2 id="move-step-4" className="move-step-title">4. Your old feed</h2>
          <p>
            Only {host ? host.label : 'your old host'} can change your old feed. Ask them to redirect it to your
            new address, and to leave it in place for a while.
          </p>
          <p className="move-addresses">
            <span>Old address: <code>{oldUrl}</code></span>
            <span>New address: <code>{newUrl || 'not entered yet'}</code></span>
          </p>
          <button type="button" className="btn btn-secondary" onClick={copyMessage}>Copy a message for them</button>
          {copied && <span className="move-status" role="status"> Copied.</span>}
        </section>

        <button type="button" className="btn btn-secondary" onClick={onBack}>Back to your feed</button>
      </main>
    </div>
  );
}
