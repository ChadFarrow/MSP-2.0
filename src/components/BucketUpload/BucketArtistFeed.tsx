// The artist feed (a publisher feed) part of the Publish step: one switch and
// three fields. The album form already has everything else a publisher feed
// needs (bucketPublisher.ts lists what comes from where), so the artist types
// only what an album does not say: who the artist is.
import type { Album } from '../../types/feed';
import type { ArtistFeedFields, ArtistFeedInBucket } from '../../utils/bucketPublisher';

export function BucketArtistFeed({
  album,
  on,
  onToggle,
  fields,
  onFields,
  inBucket,
  publisherUrl,
  linkToOther,
}: {
  album: Album;
  on: boolean;
  onToggle: (on: boolean) => void;
  fields: ArtistFeedFields;
  onFields: (fields: ArtistFeedFields) => void;
  inBucket: ArtistFeedInBucket | null;
  publisherUrl: string;
  linkToOther: boolean;
}) {
  const albums = inBucket?.status === 'feed' ? inBucket.feed.remoteItems : [];
  const thisOneIn = albums.some(item => item.feedGuid.trim().toLowerCase() === album.podcastGuid.trim().toLowerCase());
  return (
    <fieldset className="bucket-artist" id="bucket-artist-feed">
      <legend className="bucket-step-title">Artist feed</legend>
      <label className="bucket-check">
        <input type="checkbox" checked={on} onChange={e => onToggle(e.target.checked)} disabled={!inBucket || inBucket.status === 'other'} />
        Also publish my artist feed: one feed that lists every album in this bucket
      </label>
      <p className="bucket-hint">
        Podcast apps show it as your artist page, and each album points back to it. It lives at <code className="bucket-code">{publisherUrl}</code>; MSP adds each
        album you publish here.
      </p>
      {!inBucket && <p className="bucket-hint" role="status">Checking the bucket for an artist feed…</p>}
      {inBucket?.status === 'other' && (
        <p className="bucket-message bucket-warning">
          publisher.xml in this bucket is not an artist feed MSP can read, so MSP leaves it as it is.
        </p>
      )}
      {on && (
        <>
          {linkToOther && (
            <p className="bucket-message bucket-warning" role="alert">
              This album names another publisher first (in the Publisher Feed section), such as a label. MSP never replaces it, so it can not add this album to
              your artist feed. Clear this switch, or change the album's publisher first.
            </p>
          )}
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-artist-name">Artist name</label>
            <input
              id="bucket-artist-name"
              className="form-input"
              placeholder={album.author || 'Your artist or band name'}
              value={fields.title}
              onChange={e => onFields({ ...fields, title: e.target.value })}
              aria-describedby="bucket-artist-name-hint"
            />
            <span id="bucket-artist-name-hint" className="bucket-hint">Left empty: the album's Artist/Band.</span>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-artist-about">About the artist</label>
            <textarea
              id="bucket-artist-about"
              className="form-textarea"
              rows={3}
              placeholder="Who you are, where you play, what you make."
              value={fields.description}
              onChange={e => onFields({ ...fields, description: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-artist-image">Artist image address</label>
            <input
              id="bucket-artist-image"
              className="form-input"
              inputMode="url"
              placeholder={album.imageUrl || 'https://…/artist.jpg'}
              value={fields.imageUrl}
              onChange={e => onFields({ ...fields, imageUrl: e.target.value })}
              spellCheck={false}
              aria-describedby="bucket-artist-image-hint"
            />
            <span id="bucket-artist-image-hint" className="bucket-hint">Left empty: the album art. Or the address of another square image, such as one in this bucket.</span>
          </div>
          {/* A label album is not added (the alert above says why), so no line may say it is. */}
          {(albums.length > 0 || !linkToOther) && (
            <p className="bucket-hint">
              {albums.length === 0
                ? 'The artist feed is new: this album is its first.'
                : `Albums in it now: ${albums.map(a => a.title || a.feedGuid).join(', ')}.${thisOneIn || linkToOther ? '' : ' This album is added when you publish.'}`}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
