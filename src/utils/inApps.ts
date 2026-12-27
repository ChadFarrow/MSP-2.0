import { apiFetch } from './api';

type Found = { id?: number; podcastGuid?: string; url?: string };

/** Null when MSP could not ask. An unknown feed gives one empty answer. */
async function look(q: string, isIt: (feed: Found) => boolean): Promise<boolean | null> {
  try {
    const response = await apiFetch(`/api/pisearch?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const { feeds } = await response.json() as { feeds?: Found[] };
    return Array.isArray(feeds) ? feeds.some(feed => !!feed.id && isIt(feed)) : null;
  } catch {
    return null;
  }
}

/**
 * Is this feed in Podcast Index, where the music apps look? Before that, a link to the album opens
 * only the front page of the app.
 */
export const isInApps = (guid: string): Promise<boolean | null> => look(guid, feed => feed.podcastGuid === guid);

/** Does Podcast Index have this address now? Its answer for an old address can be an entry with the new one. */
export const isInAppsAt = (url: string): Promise<boolean | null> => look(url, feed => feed.url === url);
