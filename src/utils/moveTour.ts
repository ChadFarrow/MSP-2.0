/**
 * The move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Pure functions, so they run in the node test setup.
 */

import { createSupportRecipients, hasUserRecipients, isCommunitySupport } from '../types/feed';
import type { Album, ValueBlock, ValueRecipient } from '../types/feed';

/**
 * The test feed that /move loads by itself while the tour is built (Chad, 2026-12-06): the Sara Jade
 * album "Splinters" on Wavlake (feed GUID 164d8428-8ade-5317-b001-3aab2fbefd75). `/move?search=1`
 * shows the search box; `/move?feed=<address>` loads another feed. Remove this when the tour is done.
 */
export const MOVE_TEST_FEED_URL =
  'https://feeds.wavlake.com/v1/album/naddr1qqjr2dn9xd3kxdrr95cnqvtp956xvcee94skgveh94jxyvtzv5cnvv3hvvunwq3q7tc9tvnk0gcpgy8uerwk6vsxxd60lnlu93690hckwnqh68u3ffkqxpqqqzz4kt59l03';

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

/** One thing in the feed that points to Wavlake and that the artist must change. */
export interface MoveCheck {
  id: 'artist' | 'website' | 'ownerName' | 'ownerEmail' | 'payment' | 'splits' | 'audio' | 'art';
  /** Short name of the item, as the checklist shows it. */
  label: string;
  /** True when the value no longer points to Wavlake. */
  done: boolean;
  /** For audio and art: how many addresses still point to Wavlake. */
  count?: number;
  /** Own wording for the hint, when the id's default does not fit. */
  note?: string;
}

// Wavlake's own Lightning node (seen in a Wavlake feed on 2026-12-06).
const WAVLAKE_NODE = '02682b7c86f474d082fa9d274c3751291225448468691784c6f112187de975a8c2';

/** Take the OP3 stats prefix off an audio address: `https://op3.dev/e,pg=x/host/path` -> `https://host/path`. */
export function unwrapOp3(url: string): string {
  const m = /^https?:\/\/op3\.dev\/e[^/]*\/(.+)$/i.exec(url.trim());
  if (!m) return url;
  return /^https?:\/\//i.test(m[1]) ? m[1] : `https://${m[1]}`;
}

/**
 * True when an address is on wavlake.com or one of its subdomains (Chad, 2026-12-06: "anything that's
 * wavlake.com needs change"). Another host does not count, even Wavlake's own storage on Google or its
 * old CDN, and a file name with "wavlake" in it does not count.
 */
export function isWavlakeAddress(url: string): boolean {
  const parts = hostAndPath(unwrapOp3(url));
  return !!parts && isHostOrSubdomain(parts.host, 'wavlake.com');
}

/** Wavlake's own row: its node, the name "Wavlake", or its fee address. Not an artist's wallet. */
export function isWavlakeHostRow(r: ValueRecipient): boolean {
  const address = (r.address ?? '').trim().toLowerCase();
  return address === WAVLAKE_NODE || address === 'wavlake@wavlake.com' || (r.name ?? '').trim().toLowerCase() === 'wavlake';
}

/**
 * The orange tag for a recipient row in the move tour, or null. A row on a wavlake.com address points
 * to Wavlake. A row with no address is one the tour blanked (or the artist has not filled in yet).
 */
export function moveRecipientFlag(r: ValueRecipient): string | null {
  if (isCommunitySupport(r)) return null;
  if (isWavlakeRecipient(r)) return 'Change: points to Wavlake';
  if (!(r.address ?? '').trim()) return 'Add your address: the Wavlake one was removed';
  return null;
}

/** True for a recipient that is Wavlake's: a wavlake.com Lightning address, Wavlake's node, or the name Wavlake. */
export function isWavlakeRecipient(r: ValueRecipient): boolean {
  const address = (r.address ?? '').trim().toLowerCase();
  if (address === WAVLAKE_NODE) return true;
  if ((r.name ?? '').trim().toLowerCase() === 'wavlake') return true;
  const domain = address.includes('@') ? address.split('@').pop() ?? '' : '';
  return domain === 'wavlake.com' || domain.endsWith('.wavlake.com');
}

function valueHasWavlake(value: ValueBlock | undefined): boolean {
  return (value?.recipients ?? []).some(isWavlakeRecipient);
}

/**
 * How many publisher links a feed has (the main one and each further party). The tour removes all of
 * them on import: the artist's old host's publisher page is not theirs to keep, and publisher info
 * comes later (Chad, 2026-12-06).
 */
export function publisherLinkCount(album: Album): number {
  const refs = [album.publisher, ...(album.additionalPublishers ?? [])];
  return refs.filter(r => !!r && !!(r.feedGuid ?? '').trim()).length;
}

export type MoveValueOutcome =
  /** No row was the host's: nothing changed. */
  | 'unchanged'
  /** One artist wallet is left: it takes 98, and MSP and Podcast Index take 1 each. */
  | 'single'
  /** Only the host was there: no recipients are left, and the artist must add a wallet. */
  | 'wallet'
  /** Several artist wallets are left: their splits are untouched (undecided, Chad 2026-12-06). */
  | 'multi';

/**
 * The value block of a feed that moves off its host (Chad, 2026-12-06): take out every host row, and
 * treat what is left as if the artist had set it up now. One artist wallet gets 98 and the 1% MSP and
 * Podcast Index splits are added, as the editor does for a new feed. If only the host was there, no
 * recipient is left and the artist adds a wallet. Several artist wallets keep their splits for now.
 */
export function moveValueRecipients(recipients: ValueRecipient[]): { recipients: ValueRecipient[]; outcome: MoveValueOutcome; removed: number; cleared: number } {
  const touched = recipients.filter(isWavlakeRecipient);
  if (touched.length === 0) return { recipients, outcome: 'unchanged', removed: 0, cleared: 0 };
  // Wavlake's own rows (its fee, its node) go. An artist's wallet on a wavlake.com address is dead once
  // the feed leaves Wavlake, but it is a person's share: the row stays, with no address, and the artist
  // fills it in. Removing it would hand its percentage to someone else (Chad, 2026-12-06).
  const kept = recipients
    .filter(r => !isWavlakeHostRow(r))
    .map(r => (isWavlakeRecipient(r) ? { ...r, address: '' } : r));
  const removed = recipients.filter(isWavlakeHostRow).length;
  const cleared = touched.length - removed;
  const users = kept.filter(r => !isCommunitySupport(r));
  const support = kept.filter(isCommunitySupport);
  if (users.length === 0) return { recipients: [], outcome: 'wallet', removed, cleared };
  const supportRows = support.length > 0 ? support : createSupportRecipients();
  if (users.length === 1) {
    const supportTotal = createSupportRecipients().reduce((sum, r) => sum + r.split, 0);
    return { recipients: [{ ...users[0], split: 100 - supportTotal }, ...createSupportRecipients()], outcome: 'single', removed, cleared };
  }
  return { recipients: [...users, ...supportRows], outcome: 'multi', removed, cleared };
}

/**
 * What in the loaded feed still points to Wavlake. Read live from the editor's feed, so an item
 * turns done by itself when the artist changes the value. The owner name has no field in MSP, so it
 * is not here: MSP sets it when it saves.
 */
export function moveChecks(album: Album): MoveCheck[] {
  const tracks = album.tracks ?? [];
  const audio = tracks.filter(t => isWavlakeAddress(t.enclosureUrl ?? '')).length;
  const art = (isWavlakeAddress(album.imageUrl ?? '') ? 1 : 0) + tracks.filter(t => isWavlakeAddress(t.trackArtUrl ?? '')).length;
  const ownerDomain = (album.ownerEmail ?? '').trim().toLowerCase().split('@').slice(1).join('@');
  const wavlakePayment = valueHasWavlake(album.value) || tracks.some(t => t.overrideValue && valueHasWavlake(t.value));
  const recipients = album.value?.recipients ?? [];
  const blankWallet = recipients.some(r => !isCommunitySupport(r) && !(r.address ?? '').trim());
  const noWallet = !wavlakePayment && (!hasUserRecipients(recipients) || blankWallet);
  // The artist's wallets must add up to 100 minus the MSP and Podcast Index splits (98 with both).
  const walletTotal = recipients.filter(r => !isCommunitySupport(r)).reduce((sum, r) => sum + (Number(r.split) || 0), 0);
  const walletTarget = 100 - recipients.filter(isCommunitySupport).reduce((sum, r) => sum + (Number(r.split) || 0), 0);
  const splits: MoveCheck[] = hasUserRecipients(recipients) && Math.abs(walletTotal - walletTarget) > 0.001
    ? [{ id: 'splits', label: 'Split total', done: false, note: `Your wallets add up to ${walletTotal}. They must add up to ${walletTarget}.` }]
    : [];
  // Some artists add "(Wavlake)" to their name on purpose, to tell their hosts apart. The item is
  // listed only when the name has Wavlake in it, and it goes away when the artist removes it.
  const artist: MoveCheck[] = /wavlake/i.test(album.author ?? '') ? [{ id: 'artist', label: 'Artist name', done: false }] : [];
  const ownerName: MoveCheck[] = /wavlake/i.test(album.ownerName ?? '') ? [{ id: 'ownerName', label: 'Owner name', done: false }] : [];
  return [
    ...artist,
    { id: 'website', label: 'Website', done: !isWavlakeAddress(album.link ?? '') },
    ...ownerName,
    { id: 'ownerEmail', label: 'Owner email', done: !(ownerDomain === 'wavlake.com' || ownerDomain.endsWith('.wavlake.com')) },
    noWallet
      ? { id: 'payment', label: 'Your payment address', done: false, note: 'Add your own wallet address. The Wavlake one was removed.' }
      : { id: 'payment', label: 'Wavlake payment split', done: !wavlakePayment },
    ...splits,
    { id: 'audio', label: 'Audio files', done: audio === 0, count: audio },
    { id: 'art', label: 'Cover art', done: art === 0, count: art }
  ];
}
