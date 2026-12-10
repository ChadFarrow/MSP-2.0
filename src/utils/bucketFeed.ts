// The feed side of a bucket upload: what the uploaded files change in the
// album, the XML MSP writes to the bucket, and the small record of where this
// browser last published each feed.
import { createEmptyTrack } from '../types/feed';
import type { Album, Track } from '../types/feed';
import type { FeedAction } from '../store/feedStore';
import { generateRssFeed } from './xmlGenerator';
import { secondsToHHMMSS } from './audioUtils';
import { titleFromFileName } from './bucketFiles';
import type { FileRow } from './bucketFiles';

/** What one uploaded file became. */
export interface UploadedFile {
  url: string;
  size: number;
  contentType: string;
  durationSeconds?: number | null;
  width?: number | null;
  height?: number | null;
}

/**
 * The feed actions for a finished upload, computed from the album as it is at
 * dispatch time: tracks are found by id, never by an index taken before the
 * upload's awaits (the artist can reorder meanwhile). A track that was deleted
 * during the upload gets a new track instead. A new audio file never changes a
 * track's GUID, and a track keeps its title when it has one.
 */
export function uploadActions(album: Album, rows: FileRow[], uploaded: Map<string, UploadedFile>): FeedAction[] {
  const actions: FeedAction[] = [];
  const artForAudioRow = new Map<string, UploadedFile>();
  for (const row of rows) {
    if (row.target.type === 'track-art' && uploaded.has(row.id)) artForAudioRow.set(row.target.audioRowId, uploaded.get(row.id)!);
  }

  const art = rows.find(r => r.target.type === 'album-art' && uploaded.has(r.id));
  if (art) actions.push({ type: 'UPDATE_ALBUM', payload: { imageUrl: uploaded.get(art.id)!.url } });

  let added = 0;
  for (const row of rows) {
    const file = uploaded.get(row.id);
    if (!file || row.kind !== 'audio') continue;
    const fields: Partial<Track> = {
      enclosureUrl: file.url,
      enclosureLength: String(file.size),
      enclosureType: file.contentType,
      ...(file.durationSeconds ? { duration: secondsToHHMMSS(file.durationSeconds) } : {}),
    };
    const trackArt = artForAudioRow.get(row.id);
    if (trackArt) {
      fields.trackArtUrl = trackArt.url;
      if (trackArt.width) fields.trackArtWidth = trackArt.width;
      if (trackArt.height) fields.trackArtHeight = trackArt.height;
    }

    const index = row.target.type === 'track' ? album.tracks.findIndex(t => t.id === (row.target as { trackId: string }).trackId) : -1;
    if (index >= 0) {
      const track = album.tracks[index];
      actions.push({
        type: 'UPDATE_TRACK',
        payload: { index, track: track.title.trim() ? fields : { ...fields, title: titleFromFileName(row.file.name) } },
      });
    } else if (row.target.type === 'track' || row.target.type === 'new-track') {
      added++;
      const track = createEmptyTrack(album.tracks.length + added, file.contentType);
      actions.push({ type: 'ADD_TRACK', payload: { ...track, ...fields, title: titleFromFileName(row.file.name) } });
    }
  }
  return actions;
}

/** The XML MSP writes to the bucket: lastBuildDate set to now, and the feed's own address as its self link. */
export function buildBucketFeedXml(album: Album, feedUrl: string, now: Date = new Date()): string {
  return generateRssFeed({ ...album, lastBuildDate: now.toUTCString() }, { selfUrl: feedUrl });
}

/**
 * The folder name from the feed's own self link, when that link points into
 * this bucket's public address: on a new computer, an album imported from its
 * bucket URL keeps its folder.
 */
export function slugFromSelfLink(album: Album, publicBaseUrl: string): string | null {
  const raw = album.unknownChannelElements?.['atom:link'];
  const links = raw ? (Array.isArray(raw) ? raw : [raw]) : [];
  for (const link of links) {
    if (typeof link !== 'object' || link === null) continue;
    const record = link as Record<string, unknown>;
    const href = record['@_href'];
    if (record['@_rel'] !== 'self' || typeof href !== 'string' || !href.startsWith(publicBaseUrl)) continue;
    const match = href.slice(publicBaseUrl.length).match(/^([a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?)\.xml$/);
    if (match) return match[1];
  }
  return null;
}

/**
 * The query for /api/pubnotify after a bucket publish. It always carries the
 * feed's medium: without it the podping goes out as pp_podcast_update, which
 * MSP's music consumer ignores (a hot spot that came back twice).
 */
export function podcastIndexNotifyQuery(feedUrl: string, album: Pick<Album, 'podcastGuid' | 'medium'>): string {
  const params = new URLSearchParams({ url: feedUrl, guid: album.podcastGuid, medium: album.medium || 'music' });
  return params.toString();
}

// ── Where this browser published each feed (localStorage, no secrets) ──

export interface BucketPlacement {
  slug: string;
  endpoint: string;
  bucket: string;
  feedUrl: string;
  /** ETag of MSP's last feed write, for the next If-Match. */
  etag: string | null;
  publishedAt: string;
}

const PLACEMENTS_KEY = 'msp-bucket-placements';

function readPlacements(): Record<string, BucketPlacement> {
  try {
    const raw = localStorage.getItem(PLACEMENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getPlacement(podcastGuid: string): BucketPlacement | null {
  const placement = readPlacements()[podcastGuid];
  return placement && typeof placement.slug === 'string' && typeof placement.feedUrl === 'string' ? placement : null;
}

export function savePlacement(podcastGuid: string, placement: BucketPlacement): void {
  try {
    localStorage.setItem(PLACEMENTS_KEY, JSON.stringify({ ...readPlacements(), [podcastGuid]: placement }));
  } catch {
    // Storage full or blocked: the next write takes the conflict path and asks.
  }
}

export function forgetPlacement(podcastGuid: string): void {
  const all = readPlacements();
  delete all[podcastGuid];
  try {
    localStorage.setItem(PLACEMENTS_KEY, JSON.stringify(all));
  } catch {
    // Nothing to do.
  }
}
