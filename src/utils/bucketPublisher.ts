// The artist feed (a publisher feed) next to the albums in the artist's own
// bucket: one fixed file, `publisher.xml` at the bucket root, that lists every
// album MSP published there. Each album's feed points back to it with
// <podcast:publisher> (docs/claude/publisher-catalog.md: an album and its
// publisher belong together only when both sides name each other).
//
// What a publisher feed needs, and where it comes from here:
// - title, author: the artist name (default: the album's Artist/Band);
// - description: about the artist (the album form has none; the artist types it);
// - image: the artist image (default: the album art);
// - language, website (link), owner name and email: from the album;
// - podcast:guid: its own, made once and then read back from the bucket;
// - medium "publisher" and one podcast:remoteItem (medium "music") per album:
//   built here, so the artist never types a feed GUID or URL.
// Value splits stay on the albums: a publisher feed is listed, not played.
import type { Album, PublisherFeed, RemoteItem } from '../types/feed';
import { createEmptyPublisherFeed } from '../types/feed';
import { generatePublisherRssFeed } from './xmlGenerator';
import { isPublisherFeed, parsePublisherRssFeed } from './xmlParser';
import { sameGuid } from './publisherParties';
import { getObjectText } from './bucketUpload';
import type { UploadContext } from './bucketUpload';

/** The artist feed's place: fixed, so every album of the bucket finds the same one. */
export const PUBLISHER_FEED_KEY = 'publisher.xml';

export interface ArtistFeedFields {
  title: string;
  description: string;
  imageUrl: string;
}

/**
 * The fields the panel starts with: the artist feed's own, read from the bucket,
 * else empty. An empty name or image means "the album's" (resolvedArtistFields),
 * decided at Publish time, because the upload fills the album art after the
 * panel opened.
 */
export function defaultArtistFields(existing: PublisherFeed | null): ArtistFeedFields {
  return {
    title: existing?.title ?? '',
    description: existing?.description ?? '',
    imageUrl: existing?.imageUrl ?? '',
  };
}

/** What Publish writes: an empty name is the album's Artist/Band, an empty image the album art. */
export function resolvedArtistFields(fields: ArtistFeedFields, album: Album): ArtistFeedFields {
  return {
    title: fields.title.trim() || album.author.trim(),
    description: fields.description.trim(),
    imageUrl: fields.imageUrl.trim() || album.imageUrl.trim(),
  };
}

/** How the album's own publisher link stands against this artist feed. */
export type AlbumLink = 'none' | 'this' | 'other';

export function albumLinkTo(album: Album, publisherGuid: string, publisherUrl: string): AlbumLink {
  // This bucket's own publisher.xml is this artist feed, whatever GUID the link carries. A first
  // Publish links the album to a new GUID before publisher.xml is written; when that write fails,
  // or another tab created publisher.xml first, the GUID is in no feed, and only the address
  // tells that the link is MSP's own. withPublisherLink then writes the real GUID.
  const url = album.publisher?.feedUrl?.trim();
  if (url && url === publisherUrl) return 'this';
  const guid = album.publisher?.feedGuid?.trim();
  if (guid) return sameGuid(guid, publisherGuid) ? 'this' : 'other';
  // A publisher named by its address only (the Publisher Feed URL field, before a lookup fills the GUID) is still a claim.
  return url ? 'other' : 'none';
}

/**
 * The album with its <podcast:publisher> pointing at the artist feed. A role
 * the album already states for this publisher stays. An album that names
 * another publisher first (a label) is left as it is: the caller refuses, as
 * MSP never overwrites another publisher's claim.
 */
export function withPublisherLink(album: Album, publisherGuid: string, publisherUrl: string): Album {
  if (albumLinkTo(album, publisherGuid, publisherUrl) === 'other') return album;
  return { ...album, publisher: { ...album.publisher, feedGuid: publisherGuid, feedUrl: publisherUrl } };
}

/**
 * The artist feed with this album in it: added at the end the first time,
 * refreshed (address, title, art) after that. Every other album stays as it
 * is, in its place. `existing` is the feed read from the bucket, or null for
 * the first album; `newGuid` is the GUID a new artist feed gets.
 */
export function upsertAlbum(
  existing: PublisherFeed | null,
  album: Album,
  albumFeedUrl: string,
  fields: ArtistFeedFields,
  publisherUrl: string,
  now: Date,
  newGuid: string
): PublisherFeed {
  const base: PublisherFeed = existing ?? {
    ...createEmptyPublisherFeed(),
    podcastGuid: newGuid,
    pubDate: now.toUTCString(),
    language: album.language || 'en',
    link: album.link,
    ownerName: album.ownerName,
    ownerEmail: album.ownerEmail,
    // No splits on the artist feed: an empty recipient row would only fail the Save gate.
    value: { ...createEmptyPublisherFeed().value, recipients: [] },
  };
  const entry: RemoteItem = { feedGuid: album.podcastGuid, feedUrl: albumFeedUrl, medium: 'music', title: album.title || undefined, image: album.imageUrl || undefined };
  const index = base.remoteItems.findIndex(item => sameGuid(item.feedGuid, album.podcastGuid));
  const remoteItems =
    index === -1
      ? [...base.remoteItems, entry]
      : base.remoteItems.map((item, i) => (i === index ? { ...item, ...entry, feedGuid: item.feedGuid } : item)); // the row's GUID spelling, role and pin stay
  return {
    ...base,
    title: fields.title.trim(),
    author: fields.title.trim(),
    description: fields.description.trim(),
    imageUrl: fields.imageUrl.trim(),
    lastBuildDate: now.toUTCString(),
    sourceUrl: publisherUrl,
    remoteItems,
  };
}

/** The XML MSP writes to `publisher.xml`: the existing generator, with the self link from sourceUrl. */
export function buildPublisherFeedXml(feed: PublisherFeed): string {
  return generatePublisherRssFeed(feed);
}

/** What is at `publisher.xml` in the bucket: nothing, an artist feed (with its ETag), or some other file. */
export type ArtistFeedInBucket = { status: 'none' } | { status: 'feed'; feed: PublisherFeed; etag: string | null } | { status: 'other' };

/** Read the artist feed with a signed GET (fresh, past every cache). A file that is not a publisher feed is "other": MSP never replaces it. */
export async function readArtistFeed(ctx: UploadContext): Promise<ArtistFeedInBucket> {
  const found = await getObjectText(ctx, PUBLISHER_FEED_KEY);
  if (!found) return { status: 'none' };
  if (!isPublisherFeed(found.text)) return { status: 'other' };
  try {
    return { status: 'feed', feed: parsePublisherRssFeed(found.text), etag: found.etag };
  } catch {
    return { status: 'other' };
  }
}
