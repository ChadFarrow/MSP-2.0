/**
 * The move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Pure functions, so they run in the node test setup.
 */

/** One feed as /api/pisearch returns it. */
export interface PiSearchFeed {
  id: number;
  title: string;
  podcastGuid: string;
  url: string;
  image: string;
  medium?: string;
}

export type MoveSearchRow = PiSearchFeed & { onMsp: boolean };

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

/** An MSP hosted feed: the path is /api/hosted/<guid> on a musicsideproject.com host. */
function isMspHostedUrl(url: string): boolean {
  const parts = hostAndPath(url);
  return !!parts && /(^|\.)musicsideproject\.com$/.test(parts.host) && parts.path.startsWith('/api/hosted/');
}

/**
 * The rows the search screen shows: music feeds on Wavlake, plus music feeds that MSP
 * already hosts (marked, because moving one again would make a second feed with one GUID).
 * Wavlake rows come first.
 */
export function moveSearchRows(feeds: PiSearchFeed[]): MoveSearchRow[] {
  const rows: MoveSearchRow[] = [];
  for (const feed of feeds) {
    if (feed.medium !== 'music') continue;
    if (isWavlakeFeedUrl(feed.url)) rows.push({ ...feed, onMsp: false });
    else if (isMspHostedUrl(feed.url)) rows.push({ ...feed, onMsp: true });
  }
  return [...rows.filter(r => !r.onMsp), ...rows.filter(r => r.onMsp)];
}
