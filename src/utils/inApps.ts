import { apiFetch } from './api';

/**
 * Is this feed in Podcast Index, where the music apps look? Before that, a link to the album opens
 * only the front page of the app. Null when MSP could not ask.
 */
export async function isInApps(guid: string): Promise<boolean | null> {
  try {
    const response = await apiFetch(`/api/pisearch?q=${encodeURIComponent(guid)}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const { feeds } = await response.json() as { feeds?: { id?: number; podcastGuid?: string }[] };
    // An unknown GUID gives one empty feed.
    return Array.isArray(feeds) ? feeds.some(feed => !!feed.id && feed.podcastGuid === guid) : null;
  } catch {
    return null;
  }
}
