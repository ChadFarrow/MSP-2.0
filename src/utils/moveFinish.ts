/**
 * Pure parts of the move tour's last page (src/pages/MoveFinishPage.tsx): is the new address the same
 * feed, and what the artist sends to the old host. No network, no DOM.
 */
import type { Album } from '../types/feed';
import { parseRssFeed } from './xmlParser';
import { collectLinkTargets, LINK_CHECK_LIMIT, type LinkResult, type LinkTarget } from './linkCheck';

export interface NewFeedCheck {
  /** The text parsed as an RSS feed with a channel. */
  isFeed: boolean;
  /** The feed's `podcast:guid`, trimmed. Empty when the feed has none. */
  guid: string;
  /** Same GUID as the feed that is being moved (case and spaces ignored). */
  guidMatches: boolean;
  medium?: string;
  /** The parsed feed, so the page can check its audio and art. Set when `isFeed`. */
  album?: Album;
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
  return { isFeed: true, guid, guidMatches: guid !== '' && norm(guid) === norm(expectedGuid), medium: album.medium, album };
}

/**
 * Every audio and art file that the feed at the new address names: the cover, then each track's file and art,
 * once per address. These are the files the artist had to upload. Capped like the editor's link check.
 */
export function mediaTargets(album: Album): LinkTarget[] {
  const feedType = album.medium === 'video' ? 'video' : 'album';
  return collectLinkTargets({ feedType, album, publisherFeed: null }).slice(0, LINK_CHECK_LIMIT);
}

export interface MediaGroup {
  total: number;
  ok: number;
  /** Addresses that failed to load. */
  broken: string[];
  /** Addresses with no answer in time, or a format this browser cannot play: not proven, not broken. */
  unconfirmed: number;
}

export interface MediaSummary {
  audio: MediaGroup;
  art: MediaGroup;
  /** Every file has a result. */
  done: boolean;
  /** Done, at least one file, and every file loads. */
  allOk: boolean;
}

/** Audio (and video) files and art, counted separately, from the results of the browser probes. */
export function summarizeMedia(targets: LinkTarget[], links: Record<string, LinkResult>): MediaSummary {
  const group = (): MediaGroup => ({ total: 0, ok: 0, broken: [], unconfirmed: 0 });
  const audio = group();
  const art = group();
  let answered = 0;
  for (const target of targets) {
    const g = target.kind === 'image' ? art : audio;
    g.total++;
    const result = links[target.url];
    if (!result) continue;
    answered++;
    if (result.status === 'ok') g.ok++;
    else if (result.status === 'broken') g.broken.push(target.url);
    else g.unconfirmed++;
  }
  const done = answered === targets.length;
  return { audio, art, done, allOk: done && targets.length > 0 && audio.ok + art.ok === targets.length };
}

export type MediaLine = { key: string; className: string; text: string };

/** One line for the audio and one for the art. A broken address is named, so the artist knows which file to fix. */
export function mediaLines(s: MediaSummary): MediaLine[] {
  const line = (key: string, noun: string, g: MediaGroup): MediaLine | null => {
    if (g.total === 0) {
      return key === 'audio' ? { key, className: 'move-bad', text: '✗ The feed has no audio files' } : null;
    }
    const answered = g.ok + g.broken.length + g.unconfirmed;
    if (answered < g.total) return { key, className: 'move-wait', text: `… Checking ${noun} (${answered} of ${g.total})` };
    if (g.broken.length) return { key, className: 'move-bad', text: `✗ ${g.broken.length} of ${g.total} ${noun} did not load: ${g.broken.join(', ')}` };
    if (g.unconfirmed) return { key, className: 'move-bad', text: `✗ ${g.unconfirmed} of ${g.total} ${noun} could not be confirmed (no answer in time). Check again.` };
    return { key, className: 'move-ok', text: `✓ All ${g.total} ${noun} load` };
  };
  return [line('audio', 'audio files', s.audio), line('art', 'images', s.art)].filter((l): l is MediaLine => l !== null);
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
