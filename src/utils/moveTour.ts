/**
 * The move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Pure functions, so they run in the node test setup.
 */

import type { Album } from '../types/feed';

/** One feed as /api/pisearch returns it. */
export interface PiSearchFeed {
  id: number;
  title: string;
  podcastGuid: string;
  url: string;
  image: string;
  medium?: string;
}

export type MoveSearchRow = PiSearchFeed & { onMsp: boolean; host: string };

const hostAndPath = (url: string): { host: string; path: string } | null => {
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname.toLowerCase(), path: parsed.pathname };
  } catch {
    return null;
  }
};

/** A Wavlake feed address: host wavlake.com exactly, path under /feed/. */
export function isWavlakeFeedUrl(url: string): boolean {
  const parts = hostAndPath(url);
  return !!parts && parts.host === 'wavlake.com' && parts.path.startsWith('/feed/');
}

const isMspHost = (host: string): boolean =>
  host === 'musicsideproject.com' || host.endsWith('.musicsideproject.com') || host === 'msp.podtards.com';

/** An MSP hosted feed: an MSP host, and a path under /api/hosted/. */
function isMspHostedUrl(url: string): boolean {
  const parts = hostAndPath(url);
  return !!parts && isMspHost(parts.host) && parts.path.startsWith('/api/hosted/');
}

const isHostOrSubdomain = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

/**
 * Where a feed is hosted, in words an artist knows. The names are the hosts seen in Podcast
 * Index music feeds on 2026-12-06; any other host shows its domain (often the artist's own site).
 * Empty when the text is not an address.
 */
export function hostLabel(url: string): string {
  const parts = hostAndPath(url);
  if (!parts) return '';
  const host = parts.host;
  if (isHostOrSubdomain(host, 'wavlake.com')) return 'Wavlake';
  if (isHostOrSubdomain(host, 'fountain.fm')) return 'Fountain';
  if (isHostOrSubdomain(host, 'rssblue.com')) return 'RSS Blue';
  if (isHostOrSubdomain(host, 'podhome.fm')) return 'Podhome';
  if (isMspHost(host)) return 'Music Side Project';
  return host.replace(/^www\./, '');
}

/**
 * The rows the search screen shows: every music feed, in the order Podcast Index gave, each
 * with where it is hosted. A feed that MSP already hosts is marked, because moving it again
 * would make a second feed with one GUID.
 */
export function moveSearchRows(feeds: PiSearchFeed[]): MoveSearchRow[] {
  return feeds
    .filter(feed => feed.medium === 'music')
    .map(feed => ({ ...feed, onMsp: isMspHostedUrl(feed.url), host: hostLabel(feed.url) }));
}

/**
 * True when the feed saved in this browser holds real work: a title, or a track with a title or
 * an audio address. A blank new feed does not count. The tour asks before it replaces real work.
 */
export function draftHasContent(album: Album | null): boolean {
  if (!album) return false;
  if ((album.title ?? '').trim()) return true;
  return (album.tracks ?? []).some(track => (track.title ?? '').trim() || (track.enclosureUrl ?? '').trim());
}
