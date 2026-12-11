// Publish the album's feed to the bucket (last, after the media), and with it,
// when the artist wants it, the artist feed (publisher.xml) that lists every
// album there; check that the public address serves them, and tell Podcast
// Index and the apps.
import { useEffect, useState } from 'react';
import { useFeed } from '../../store/feedStore';
import { apiFetch } from '../../utils/api';
import { feedKey, publicUrlFor, testOnlyReason } from '../../utils/bucketHost';
import { providerById } from '../../utils/bucketProviders';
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
import { BucketArtistFeed } from './BucketArtistFeed';
import {
  albumLinkTo,
  buildPublisherFeedXml,
  defaultArtistFields,
  resolvedArtistFields,
  PUBLISHER_FEED_KEY,
  readArtistFeed,
  upsertAlbum,
  withPublisherLink,
} from '../../utils/bucketPublisher';
import type { ArtistFeedFields, ArtistFeedInBucket } from '../../utils/bucketPublisher';
import type { PublisherFeed } from '../../types/feed';

type Conflict = Extract<FeedWriteResult, { status: 'conflict' }>;

interface CheckResult {
  feed: 'same' | 'different' | 'missing' | 'unreachable';
  /** The artist feed, when it was published too. */
  artist?: 'same' | 'different' | 'missing' | 'unreachable';
  mediaOk: number;
  mediaTotal: number;
  mediaBad: string[];
}

export function BucketPublish({ session, slug, onPublished }: { session: BucketSession; slug: string; onPublished: (placement: BucketPlacement) => void }) {
  const { state, dispatch } = useFeed();
  const album = state.album;
  const target = session.target;
  const feedUrl = publicUrlFor(target, feedKey(slug));
  const publisherUrl = publicUrlFor(target, PUBLISHER_FEED_KEY);
  const testOnly = testOnlyReason(providerById(target.provider), target.publicBaseUrl);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [lastXml, setLastXml] = useState<string | null>(null);
  const [lastArtistXml, setLastArtistXml] = useState<string | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmPi, setConfirmPi] = useState(false);
  const [piResult, setPiResult] = useState<{ type: 'success' | 'error'; text: string; url?: string } | null>(null);
  const [artistInBucket, setArtistInBucket] = useState<ArtistFeedInBucket | null>(null);
  const [artistOn, setArtistOn] = useState(false);
  const [artistFields, setArtistFields] = useState<ArtistFeedFields>(() => defaultArtistFields(null));
  // The GUID a new artist feed gets; once publisher.xml exists, its own GUID is read back from it.
  const [newPublisherGuid] = useState(() => crypto.randomUUID());
  const [artistPublished, setArtistPublished] = useState<string | null>(null);

  // What is at publisher.xml now: an artist feed turns the switch on and fills the fields from it.
  useEffect(() => {
    let live = true;
    readArtistFeed({ target, credentials: session.credentials }).then(
      found => {
        if (!live) return;
        setArtistInBucket(found);
        if (found.status === 'feed') {
          setArtistOn(true);
          setArtistFields(defaultArtistFields(found.feed));
        }
      },
      () => {
        if (live) setArtistInBucket({ status: 'none' });
      }
    );
    return () => {
      live = false;
    };
    // Read once per bucket; the session's credentials stay the same while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see the line above
  }, [target.endpoint, target.bucket]);

  const artistGuid = artistInBucket?.status === 'feed' ? artistInBucket.feed.podcastGuid : newPublisherGuid;
  const linkToOther = artistOn && albumLinkTo(album, artistGuid, publisherUrl) === 'other';

  const placement = album.podcastGuid ? getPlacement(album.podcastGuid) : null;
  const placedHere = placement && placement.endpoint === target.endpoint && placement.bucket === target.bucket && placement.slug === slug ? placement : null;

  const runChecks = async (xml: string, artistXml?: string | null) => {
    setBusy('Checking the public address…');
    const feed = await checkPublicFeed(feedUrl, xml);
    const artist = artistXml ? await checkPublicFeed(publisherUrl, artistXml) : undefined;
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
      artist,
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
    try {
      // The artist feed first in memory: the album must point back to it before its own XML is built.
      let albumToWrite = album;
      let artist: { feed: PublisherFeed; xml: string; etag: string | null } | null = null;
      if (artistOn) {
        setBusy('Reading the artist feed…');
        const found = await readArtistFeed(ctx);
        if (found.status === 'other') {
          setError('publisher.xml in this bucket is not an artist feed MSP can read, so MSP leaves it. Clear "Also publish my artist feed" to publish the album alone.');
          return;
        }
        if (found.status === 'feed' && !found.etag) {
          setError('The bucket answers without an ETag header, so MSP can not update the artist feed without a risk of overwriting another change. Paste the upload CORS policy from "Before you connect" again (it lets the browser read the ETag), or clear "Also publish my artist feed" to publish the album alone.');
          return;
        }
        const existing = found.status === 'feed' ? found.feed : null;
        const guid = existing?.podcastGuid || newPublisherGuid;
        if (albumLinkTo(album, guid, publisherUrl) === 'other') {
          setError('This album names another publisher first, so MSP can not add it to your artist feed. Clear "Also publish my artist feed", or change the album\'s publisher.');
          return;
        }
        albumToWrite = withPublisherLink(album, guid, publisherUrl);
        const feed = upsertAlbum(existing, albumToWrite, feedUrl, resolvedArtistFields(artistFields, albumToWrite), publisherUrl, new Date(), newPublisherGuid);
        const artistBlockers = getSaveBlockers({ feedType: 'publisher', album, publisherFeed: feed }, 'publish');
        if (artistBlockers.length) {
          setError(`Artist feed: ${formatSaveBlockers(artistBlockers)}`);
          return;
        }
        artist = { feed, xml: buildPublisherFeedXml(feed), etag: found.status === 'feed' ? found.etag : null };
      }

      const xml = buildBucketFeedXml(albumToWrite, feedUrl);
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
      if (albumToWrite !== album) dispatch({ type: 'UPDATE_ALBUM', payload: { publisher: albumToWrite.publisher } });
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

      let artistXml: string | null = null;
      if (artist) {
        setBusy('Publishing the artist feed (publisher.xml)…');
        // The album feed is already written: an error here must not say that nothing was published.
        try {
          const written = await writeFeed(ctx, PUBLISHER_FEED_KEY, artist.xml, artist.feed.podcastGuid, { lastEtag: artist.etag });
          if (written.status === 'conflict') {
            setError(
              written.sameFeed
                ? 'The album feed is published, but the artist feed changed while MSP wrote it (another browser or tool). Select Publish again: MSP reads it fresh and adds this album.'
                : 'The album feed is published, but another artist feed was written to publisher.xml at the same time. Select Publish again: MSP reads that feed and adds this album to it.'
            );
          } else {
            artistXml = artist.xml;
            setArtistInBucket({ status: 'feed', feed: artist.feed, etag: written.etag });
            setArtistPublished(artist.feed.podcastGuid);
          }
        } catch (e) {
          setError(`The album feed is published, but the artist feed was not written: ${e instanceof BucketError ? e.message : 'the storage host did not answer.'} Select Publish again.`);
        }
      }
      setLastArtistXml(artistXml);
      await runChecks(xml, artistXml);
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
      const response = await apiFetch(`/api/pubnotify?${podcastIndexNotifyQuery(feedUrl, album)}`);
      const data = await response.json().catch(() => ({}));
      if (response.ok && artistPublished) {
        // The artist feed goes second, with medium "publisher", so a failure there never hides the album's result.
        const artistResponse = await apiFetch(`/api/pubnotify?${podcastIndexNotifyQuery(publisherUrl, { podcastGuid: artistPublished, medium: 'publisher' })}`).catch(() => null);
        setPiResult({
          type: artistResponse?.ok ? 'success' : 'error',
          text: artistResponse?.ok
            ? 'Podcast Index has the album feed and the artist feed, and podcast apps were told to fetch them.'
            : 'Podcast Index has the album feed, but did not take the artist feed. Try again in a minute.',
          url: data.podcastIndexUrl,
        });
      } else if (response.ok) {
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
    : testOnly
      ? testOnly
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
      <BucketArtistFeed
        album={album}
        on={artistOn}
        onToggle={setArtistOn}
        fields={artistFields}
        onFields={setArtistFields}
        inBucket={artistInBucket}
        publisherUrl={publisherUrl}
        linkToOther={linkToOther}
      />
      <div className="bucket-actions">
        <button type="button" className="btn btn-primary" onClick={() => publish()} disabled={!!busy || linkToOther}>
          {artistOn ? (placedHere ? 'Publish the changes and the artist feed' : 'Publish the album and artist feeds') : placedHere ? 'Publish the changes' : 'Publish the feed'}
        </button>
        {lastXml && (
          <button type="button" className="btn btn-secondary" onClick={() => runChecks(lastXml, lastArtistXml).finally(() => setBusy(null))} disabled={!!busy}>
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
        <div className={`bucket-message ${check.feed === 'same' && (!check.artist || check.artist === 'same') && check.mediaOk === check.mediaTotal ? 'bucket-success' : 'bucket-warning'}`} role="status">
          <p>
            {check.feed === 'same' && 'Published. The public address serves the new feed.'}
            {check.feed === 'different' && 'Published, but the public address still serves another copy. Wait a minute and select Check again.'}
            {check.feed === 'missing' && 'Published, but the public address answers "not found". Check the public address in the connection.'}
            {check.feed === 'unreachable' && 'Published, but MSP could not read the public address. Check that the CORS policy allows GET.'}
          </p>
          {check.artist && (
            <p>
              {check.artist === 'same' && 'The artist feed is published too, with this album in it.'}
              {check.artist === 'different' && 'The artist feed is published, but its public address still serves another copy. Wait a minute and select Check again.'}
              {(check.artist === 'missing' || check.artist === 'unreachable') && 'The artist feed is published, but MSP could not read it at its public address.'}
            </p>
          )}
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
        message={`Podcast Index lists ${feedUrl}${artistPublished ? ` and your artist feed ${publisherUrl}` : ''} in podcast apps. A listing can not be taken back, and apps keep this address. Send it?`}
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
