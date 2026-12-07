/**
 * Pure parts of the move tour's last page (src/pages/MoveFinishPage.tsx): is the new address the same
 * feed, and what the artist sends to the old host. No network, no DOM.
 */
import { parseRssFeed } from './xmlParser';

export interface NewFeedCheck {
  /** The text parsed as an RSS feed with a channel. */
  isFeed: boolean;
  /** The feed's `podcast:guid`, trimmed. Empty when the feed has none. */
  guid: string;
  /** Same GUID as the feed that is being moved (case and spaces ignored). */
  guidMatches: boolean;
  medium?: string;
}

const norm = (guid: string): string => guid.trim().toLowerCase();

/** Reads the XML found at the artist's new address and compares its feed GUID with the moved feed's. */
export function checkNewFeedXml(xml: string, expectedGuid: string): NewFeedCheck {
  let album;
  try {
    album = parseRssFeed(xml);
  } catch {
    return { isFeed: false, guid: '', guidMatches: false };
  }
  const guid = (album.podcastGuid ?? '').trim();
  return { isFeed: true, guid, guidMatches: guid !== '' && norm(guid) === norm(expectedGuid), medium: album.medium };
}

/**
 * The message the artist copies and sends to the old host. Only the old host can redirect the old feed
 * (a 301) and add `itunes:new-feed-url`: the tour cannot touch it. The tag name is Apple's; no Podcast Index
 * tag is named here because none was confirmed (2026-12-06).
 */
export function moveOldHostMessage(o: { title: string; guid: string; oldUrl: string; newUrl: string; hostLabel: string | null }): string {
  const host = o.hostLabel ?? 'your host';
  const newUrl = o.newUrl.trim() || '<your new feed address>';
  return [
    `Hello ${host},`,
    '',
    `I moved my music feed "${o.title}" to a new address. Please point the old feed at it:`,
    '',
    `Old feed address: ${o.oldUrl}`,
    `New feed address: ${newUrl}`,
    `Feed GUID (it stays the same): ${o.guid}`,
    '',
    'Please do this:',
    '1. Redirect the old feed address to the new one with a 301 redirect.',
    `2. Add <itunes:new-feed-url>${newUrl}</itunes:new-feed-url> to the old feed.`,
    '3. Do not delete the old feed yet. Keep both in place for at least four weeks.',
    '',
    'Thank you.'
  ].join('\n');
}
