// The feed files MSP writes to a file host, and how a move changes them
// (docs/studio-parity.md).
//
// - A written feed always carries a fresh lastBuildDate and its own
//   <atom:link rel="self"> (the hosted address), in place of any self link it
//   came with.
// - A move rewrites the address of each file MSP placed on the host,
//   everywhere in the release: enclosures, art, alternate versions,
//   transcripts, and elements MSP only passes through.
// - A pointer file is the whole feed at its new address, plus
//   <itunes:new-feed-url> naming that address, written for the old address.
//   It keeps every GUID, so an app that does not know the tag still plays the
//   release, and an app that knows it moves to the new address.
//
// Pure and node-safe.
import type { Album } from '../../types/feed';
import { generateRssFeed } from '../xmlGenerator';

type Elements = Record<string, unknown>;

function isSelfLink(link: unknown): boolean {
  return typeof link === 'object' && link !== null && (link as Elements)['@_rel'] === 'self';
}

/** The passthrough elements with the self link set to this address, other atom:links kept. */
function withSelfLinkElement(elements: Elements | undefined, feedUrl: string): Elements {
  const next: Elements = { ...(elements ?? {}) };
  const raw = next['atom:link'];
  const others = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(link => !isSelfLink(link));
  const self = { '@_href': feedUrl, '@_rel': 'self', '@_type': 'application/rss+xml' };
  next['atom:link'] = others.length > 0 ? [self, ...others] : self;
  return next;
}

/** The release as written at this address: fresh lastBuildDate, own self link, no new-feed-url. */
export function albumForAddress(album: Album, feedUrl: string, now: Date): Album {
  const elements = withSelfLinkElement(album.unknownChannelElements, feedUrl);
  delete elements['itunes:new-feed-url'];
  return { ...album, lastBuildDate: now.toUTCString(), unknownChannelElements: elements };
}

/** The feed text for a release at its address on a host. */
export function buildHostFeedXml(album: Album, feedUrl: string, now: Date): { album: Album; xml: string } {
  const written = albumForAddress(album, feedUrl, now);
  return { album: written, xml: generateRssFeed(written) };
}

/**
 * The pointer file for an old feed address: the release as it is at the new
 * address, with the old address as its self link and <itunes:new-feed-url>
 * naming the new one.
 */
export function buildPointerFeedXml(album: Album, oldFeedUrl: string, newFeedUrl: string, now: Date): string {
  const elements = withSelfLinkElement(album.unknownChannelElements, oldFeedUrl);
  elements['itunes:new-feed-url'] = newFeedUrl;
  return generateRssFeed({ ...album, lastBuildDate: now.toUTCString(), unknownChannelElements: elements });
}

/**
 * The release with each address in the map changed to its new value,
 * anywhere in the release, passthrough elements included. Only a whole value
 * matches: the album goes through JSON and each address is replaced as a
 * quoted JSON string, so "…/cover.jpg" never changes "…/cover.jpg.bak" and a
 * site link that only starts with the host's address stays as it is.
 */
export function rewriteAddresses(album: Album, moved: Map<string, string>): Album {
  const quoted = new Map<string, string>();
  for (const [from, to] of moved) {
    if (from !== to) quoted.set(JSON.stringify(from), JSON.stringify(to));
  }
  if (quoted.size === 0) return album;
  const json = JSON.stringify(album);
  // One pass, longest first, so a new address is never matched again as an old one.
  const pattern = new RegExp(
    [...quoted.keys()].sort((a, b) => b.length - a.length).map(q => q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
    'g'
  );
  const next = json.replace(pattern, match => quoted.get(match) ?? match);
  return next === json ? album : (JSON.parse(next) as Album);
}

/** The date of a feed's <lastBuildDate>, or null. */
export function feedLastBuildDate(xml: string): Date | null {
  const text = xml.match(/<lastBuildDate>\s*([^<]{1,80}?)\s*<\/lastBuildDate>/i)?.[1];
  if (!text) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The <podcast:guid> of a feed's channel, or null. */
export function feedPodcastGuid(xml: string): string | null {
  return xml.match(/<podcast:guid>\s*([^<]{1,200}?)\s*<\/podcast:guid>/i)?.[1] ?? null;
}
