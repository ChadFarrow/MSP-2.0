// Publish the album's feed to the bucket (last, after the media), check that
// the public address serves it, and tell Podcast Index and the apps.
import { useState } from 'react';
import { useFeed } from '../../store/feedStore';
import { feedKey, isR2DevUrl, publicUrlFor } from '../../utils/bucketHost';
import { BucketError, checkPublicFeed, checkPublicMedia, headObject, writeFeed } from '../../utils/bucketUpload';
import type { FeedWriteResult, UploadContext } from '../../utils/bucketUpload';
import { buildBucketFeedXml, getPlacement, podcastIndexNotifyQuery, savePlacement } from '../../utils/bucketFeed';
import type { BucketPlacement } from '../../utils/bucketFeed';
import { touchSession } from '../../utils/bucketKeys';
import type { BucketSession } from '../../utils/bucketKeys';
import { formatSaveBlockers, getSaveBlockers } from '../../utils/feedChecks';
import { getFeedUrlError } from '../../utils/urlValidation';
import { isGuardRefusal } from '../../utils/verifyFeedUrl';
import { ConfirmModal } from '../modals/ConfirmModal';

type Conflict = Extract<FeedWriteResult, { status: 'conflict' }>;

interface CheckResult {
  feed: 'same' | 'different' | 'missing' | 'unreachable';
  mediaOk: number;
  mediaTotal: number;
  mediaBad: string[];
}

export function BucketPublish({ session, slug, onPublished }: { session: BucketSession; slug: string; onPublished: (placement: BucketPlacement) => void }) {
  const { state } = useFeed();
  const album = state.album;
  const target = session.target;
  const feedUrl = publicUrlFor(target, feedKey(slug));
  const devUrl = isR2DevUrl(target.publicBaseUrl);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [lastXml, setLastXml] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmPi, setConfirmPi] = useState(false);
  const [piResult, setPiResult] = useState<{ type: 'success' | 'error'; text: string; url?: string } | null>(null);

  const placement = album.podcastGuid ? getPlacement(album.podcastGuid) : null;
  const placedHere = placement && placement.endpoint === target.endpoint && placement.bucket === target.bucket && placement.slug === slug ? placement : null;

  const runChecks = async (xml: string) => {
    setBusy('Checking the public address…');
    const feed = await checkPublicFeed(feedUrl, xml);
    const media: { url: string; size: number | null }[] = [];
    if (album.imageUrl.startsWith(target.publicBaseUrl)) media.push({ url: album.imageUrl, size: null });
    for (const track of album.tracks) {
      if (track.enclosureUrl.startsWith(target.publicBaseUrl)) media.push({ url: track.enclosureUrl, size: Number(track.enclosureLength) || null });
      if (track.trackArtUrl?.startsWith(target.publicBaseUrl)) media.push({ url: track.trackArtUrl, size: null });
    }
    const results = await Promise.all(
      media.map(async m => (m.size ? checkPublicMedia(m.url, m.size) : checkPublicMediaLoads(m.url)))
    );
    setCheck({
      feed,
      mediaOk: results.filter(Boolean).length,
      mediaTotal: media.length,
      mediaBad: media.filter((_, i) => !results[i]).map(m => m.url.slice(target.publicBaseUrl.length)),
    });
  };

  const publish = async (replace?: { etag: string | null }) => {
    setError(null);
    setPiResult(null);
    setCheck(null);
    const blockers = getSaveBlockers({ feedType: 'album', album, publisherFeed: null }, 'publish');
    if (blockers.length) return setError(formatSaveBlockers(blockers));
    if (!album.podcastGuid) return setError('The feed has no Podcast GUID. Add one in Album Info first.');

    const ctx: UploadContext = { target, credentials: session.credentials };
    touchSession();
    const xml = buildBucketFeedXml(album, feedUrl);
    try {
      setBusy(`Publishing ${slug}.xml…`);
      let replaceEtag = replace?.etag ?? null;
      if (replace && !replaceEtag) replaceEtag = (await headObject(ctx, feedKey(slug))).etag;
      const result = await writeFeed(ctx, feedKey(slug), xml, album.podcastGuid, {
        lastEtag: placedHere?.etag ?? null,
        replaceEtag,
        unconditional: !!replace && !replaceEtag,
      });
      if (result.status === 'conflict') {
        setConflict(result);
        return;
      }
      setConflict(null);
      const next: BucketPlacement = {
        slug,
        endpoint: target.endpoint,
        bucket: target.bucket,
        feedUrl,
        etag: result.etag,
        publishedAt: new Date().toISOString(),
      };
      savePlacement(album.podcastGuid, next);
      onPublished(next);
      setLastXml(xml);
      await runChecks(xml);
    } catch (e) {
      setError(e instanceof BucketError ? e.message : 'The feed was not published.');
    } finally {
      setBusy(null);
      touchSession();
    }
  };

  const sendToPodcastIndex = async () => {
    setConfirmPi(false);
    setPiResult(null);
    setBusy('Telling Podcast Index…');
    try {
      const response = await fetch(`/api/pubnotify?${podcastIndexNotifyQuery(feedUrl, album)}`);
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setPiResult({ type: 'success', text: 'Podcast Index has the feed, and podcast apps were told to fetch it.', url: data.podcastIndexUrl });
      } else if (isGuardRefusal(data)) {
        setPiResult({ type: 'error', text: `Podcast Index was not told: ${data.error}` });
      } else {
        setPiResult({ type: 'error', text: 'Podcast Index did not answer. Try again in a minute, or use Save → Submit to PodcastIndex.' });
      }
    } catch {
      setPiResult({ type: 'error', text: 'Podcast Index did not answer. Try again in a minute, or use Save → Submit to PodcastIndex.' });
    } finally {
      setBusy(null);
    }
  };

  const feedUrlError = getFeedUrlError(feedUrl);
  const piBlocked = album.itunesBlock
    ? 'Listing is set to hidden, so MSP does not send this feed to Podcast Index.'
    : devUrl
      ? 'An r2.dev address is for tests: Cloudflare limits its speed, and apps keep the first address they see. Connect a custom domain to the bucket before you send the feed to Podcast Index.'
      : !feedUrl.startsWith('https://')
        ? 'Podcast Index needs an https address. This one is for local tests only.'
        : feedUrlError;

  const conflictDate = conflict?.lastModified ? new Date(conflict.lastModified).toLocaleString() : null;

  return (
    <div className="bucket-step">
      <h3 className="bucket-step-title">3. Feed</h3>
      <p className="bucket-hint">
        Feed address: <code className="bucket-code">{feedUrl}</code>{' '}
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => navigator.clipboard.writeText(feedUrl).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </p>
      {placedHere && (
        <p className="bucket-hint">Last published from this browser: {new Date(placedHere.publishedAt).toLocaleString()}.</p>
      )}
      <div className="bucket-actions">
        <button type="button" className="btn btn-primary" onClick={() => publish()} disabled={!!busy}>
          {placedHere ? 'Publish the changes' : 'Publish the feed'}
        </button>
        {lastXml && (
          <button type="button" className="btn btn-secondary" onClick={() => runChecks(lastXml).finally(() => setBusy(null))} disabled={!!busy}>
            Check again
          </button>
        )}
      </div>

      {conflict && (
        <div className="bucket-message bucket-warning" role="alert">
          {conflict.sameFeed ? (
            <>
              <p>
                This feed is already in the bucket{conflictDate ? `, last changed ${conflictDate}` : ''}, and this browser did not write that copy (another computer or
                tool did). Replace it with the feed on this page?
              </p>
              <div className="bucket-actions">
                <button type="button" className="btn btn-primary" onClick={() => publish({ etag: conflict.etag })} disabled={!!busy}>Replace it</button>
                <button type="button" className="btn btn-secondary" onClick={() => setConflict(null)}>Keep the one in the bucket</button>
              </div>
            </>
          ) : (
            <p>
              Another {conflict.existingGuid ? 'feed' : 'file'} is already at {slug}.xml in this bucket. MSP does not replace it. Change the folder name in step 1.
            </p>
          )}
        </div>
      )}
      {busy && <p className="bucket-message" role="status">{busy}</p>}
      {error && <p className="bucket-message bucket-error" role="alert">{error}</p>}

      {check && (
        <div className={`bucket-message ${check.feed === 'same' && check.mediaOk === check.mediaTotal ? 'bucket-success' : 'bucket-warning'}`} role="status">
          <p>
            {check.feed === 'same' && 'Published. The public address serves the new feed.'}
            {check.feed === 'different' && 'Published, but the public address still serves another copy. Wait a minute and select Check again.'}
            {check.feed === 'missing' && 'Published, but the public address answers "not found". Check the public address in the connection.'}
            {check.feed === 'unreachable' && 'Published, but MSP could not read the public address. Check that the CORS policy allows GET.'}
          </p>
          {check.mediaTotal > 0 && (
            <p>
              {check.mediaOk} of {check.mediaTotal} files answer at their public address
              {check.mediaBad.length > 0 && `; not found or a different size: ${check.mediaBad.join(', ')}`}.
            </p>
          )}
        </div>
      )}

      {(check?.feed === 'same' || placedHere) && (
        <div className="bucket-pi">
          <h3 className="bucket-step-title">4. Tell podcast apps</h3>
          {piBlocked ? (
            <p className="bucket-hint">{piBlocked}</p>
          ) : (
            <>
              <p className="bucket-hint">
                Sends the feed address to Podcast Index, which lists it in podcast apps, and sends a podping so apps fetch the newest copy. Use it again after each
                update.
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmPi(true)} disabled={!!busy}>Send to Podcast Index</button>
            </>
          )}
          {piResult && (
            <p className={`bucket-message ${piResult.type === 'error' ? 'bucket-error' : 'bucket-success'}`} role="status">
              {piResult.text}
              {piResult.url && (
                <> <a href={piResult.url} target="_blank" rel="noopener noreferrer">Open it on Podcast Index</a></>
              )}
            </p>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={confirmPi}
        title="Send to Podcast Index"
        message={`Podcast Index lists ${feedUrl} in podcast apps. A listing can not be taken back, and apps keep this address. Send it?`}
        confirmText="Send"
        onConfirm={sendToPodcastIndex}
        onCancel={() => setConfirmPi(false)}
      />
    </div>
  );
}

/** An image or a file of unknown size: a public HEAD that answers 200 is enough. */
async function checkPublicMediaLoads(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    return response.ok;
  } catch {
    return false;
  }
}
