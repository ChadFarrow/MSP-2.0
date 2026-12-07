/**
 * The move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Pure functions, so they run in the node test setup.
 */

import { createSupportRecipients, hasUserRecipients, isCommunitySupport } from '../types/feed';
import type { Album, ValueBlock, ValueRecipient } from '../types/feed';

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
 * What a host's own value rows look like. Known for Wavlake and Fountain, from real feeds (2026-12-06). A
 * host without this has no value clean-up yet, because a wrong guess would delete an artist's wallet.
 */
export interface MoveHostValueRules {
  /** The host's own Lightning node. */
  node?: string;
  /** The host's own fee addresses. */
  feeAddresses: string[];
  /** Recipient names that are the host's own row (lower case). */
  names: string[];
  /** An address on one of these domains is dead once the feed leaves the host. */
  walletDomains: string[];
}

/** A host that artists move away from. */
export interface MoveHost {
  id: string;
  /** In words an artist knows. */
  label: string;
  /** The host's own domains. A subdomain counts. */
  domains: string[];
  /** The host name inside an artist or owner name ("Band (Wavlake)"). */
  namePattern: RegExp;
  value?: MoveHostValueRules;
}

// Wavlake's own Lightning node (seen in a Wavlake feed on 2026-12-06).
const WAVLAKE_NODE = '02682b7c86f474d082fa9d274c3751291225448468691784c6f112187de975a8c2';

export const WAVLAKE_HOST: MoveHost = {
  id: 'wavlake', label: 'Wavlake', domains: ['wavlake.com'], namePattern: /wavlake/i,
  value: { node: WAVLAKE_NODE, feeAddresses: ['wavlake@wavlake.com'], names: ['wavlake'], walletDomains: ['wavlake.com'] }
};

/**
 * The hosts seen in Podcast Index music feeds on 2026-12-06. A feed on any other domain is taken as
 * self-hosted: the tour flags nothing in it (the Doerfels feed, 2026-12-06).
 */
export const MOVE_HOSTS: MoveHost[] = [
  WAVLAKE_HOST,
  // Value rules from one real Fountain feed (2026-12-06): the fee row is boostbot@fountain.fm. An artist's
  // @fountain.fm address stays: Fountain is a podcast app, and its wallet works without its hosting (Chad).
  {
    id: 'fountain', label: 'Fountain', domains: ['fountain.fm'], namePattern: /fountain/i,
    value: { feeAddresses: ['boostbot@fountain.fm'], names: ['fountain'], walletDomains: [] }
  },
  { id: 'rssblue', label: 'RSS Blue', domains: ['rssblue.com'], namePattern: /rss ?blue/i },
  { id: 'podhome', label: 'Podhome', domains: ['podhome.fm'], namePattern: /pod ?home/i },
  // Two real Epoch feeds (2026-12-06): audio and art sit on Epoch's own Supabase storage project, and the feed
  // pays two Epoch fee rows (8% + 1%). The "Phantom Power Music" row (radio@epochwallet.xyz) is a label, not
  // Epoch, so it stays. An artist's own wallet (a Fountain address) stays too.
  {
    id: 'epoch', label: 'Epoch Radio', domains: ['epochradio.com', 'ytrdgmoucoypnximyqhi.supabase.co'], namePattern: /epoch/i,
    value: {
      feeAddresses: ['epochhosting@epochwallet.xyz', 'epoch-radio-features@epochwallet.xyz'],
      names: ['epoch radio hosting', 'epoch radio services'], walletDomains: []
    }
  }
];

const onHost = (host: string, moveHost: MoveHost): boolean => moveHost.domains.some(d => isHostOrSubdomain(host, d));

/** The host that a feed address is on, or null (self-hosted, MSP, or not an address). */
export function findMoveHost(url: string): MoveHost | null {
  const parts = hostAndPath(url);
  return (parts && MOVE_HOSTS.find(h => onHost(parts.host, h))) || null;
}

/** The host with this id, or null. */
export function getMoveHost(id: string | null | undefined): MoveHost | null {
  return MOVE_HOSTS.find(h => h.id === id) ?? null;
}

/**
 * Where a feed is hosted, in words an artist knows. Hosts that are not in the table show their
 * domain (often the artist's own site). Empty when the text is not an address.
 */
export function hostLabel(url: string): string {
  const parts = hostAndPath(url);
  if (!parts) return '';
  const known = findMoveHost(url);
  if (known) return known.label;
  if (isMspHost(parts.host)) return 'Music Side Project';
  return parts.host.replace(/^www\./, '');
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

/** Take the OP3 stats prefix off an audio address: `https://op3.dev/e,pg=x/host/path` -> `https://host/path`. */
export function unwrapOp3(url: string): string {
  const m = /^https?:\/\/op3\.dev\/e[^/]*\/(.+)$/i.exec(url.trim());
  if (!m) return url;
  return /^https?:\/\//i.test(m[1]) ? m[1] : `https://${m[1]}`;
}

/**
 * True when an address is on the host's own domain or one of its subdomains (Chad, 2026-12-06:
 * "anything that's wavlake.com needs change"). Another host does not count, even the host's own
 * storage on Google or its old CDN, and a file name with the host's name in it does not count.
 */
export function isHostAddress(url: string, host: MoveHost = WAVLAKE_HOST): boolean {
  const parts = hostAndPath(unwrapOp3(url));
  return !!parts && onHost(parts.host, host);
}

/** The Wavlake case of isHostAddress. */
export const isWavlakeAddress = (url: string): boolean => isHostAddress(url, WAVLAKE_HOST);

const lower = (s: string | undefined): string => (s ?? '').trim().toLowerCase();

/** The host's own row: its node, one of its names, or its fee address. Not an artist's wallet. */
export function isHostRow(r: ValueRecipient, host: MoveHost = WAVLAKE_HOST): boolean {
  const v = host.value;
  if (!v) return false;
  const address = lower(r.address);
  return (!!v.node && address === v.node) || v.feeAddresses.includes(address) || v.names.includes(lower(r.name));
}

/** True for a recipient that is the host's: its own row, or a wallet on a domain that dies with the move. */
export function isHostRecipient(r: ValueRecipient, host: MoveHost = WAVLAKE_HOST): boolean {
  const v = host.value;
  if (!v) return false;
  if (isHostRow(r, host)) return true;
  const address = lower(r.address);
  const domain = address.includes('@') ? address.split('@').pop() ?? '' : '';
  return v.walletDomains.some(d => isHostOrSubdomain(domain, d));
}

/** The Wavlake cases of isHostRow and isHostRecipient. */
export const isWavlakeHostRow = (r: ValueRecipient): boolean => isHostRow(r, WAVLAKE_HOST);
export const isWavlakeRecipient = (r: ValueRecipient): boolean => isHostRecipient(r, WAVLAKE_HOST);

/**
 * The orange tag for a recipient row in the move tour, or null. A row that is the host's points to
 * the host. A row with no address is one the tour blanked (or the artist has not filled in yet).
 */
export function moveRecipientFlag(r: ValueRecipient, host: MoveHost = WAVLAKE_HOST): string | null {
  if (isCommunitySupport(r)) return null;
  if (isHostRecipient(r, host)) return `Change: points to ${host.label}`;
  if (host.value && !(r.address ?? '').trim()) return `Add your address: the ${host.label} one was removed`;
  return null;
}

function valueHasHost(value: ValueBlock | undefined, host: MoveHost): boolean {
  return (value?.recipients ?? []).some(r => isHostRecipient(r, host));
}

/**
 * The feed's publisher links without the ones on the host's domain. The host's publisher page is not
 * the artist's to keep (publisher info comes later, Chad 2026-12-06), but a self-hosted publisher
 * feed is: it stays. A link with no address stays too, because it cannot be told from a self-hosted
 * one. When the main publisher goes and another party is left, that party becomes the main one.
 */
export function moveWithoutHostPublishers(album: Album, host: MoveHost = WAVLAKE_HOST): {
  publisher: Album['publisher'];
  additionalPublishers: Album['additionalPublishers'];
  removed: number;
} {
  const refs = [album.publisher, ...(album.additionalPublishers ?? [])].filter(
    (r): r is NonNullable<Album['publisher']> => !!r && !!(r.feedGuid ?? '').trim()
  );
  const kept = refs.filter(r => !isHostAddress(r.feedUrl ?? '', host));
  const rest = kept.slice(1);
  return { publisher: kept[0], additionalPublishers: rest.length > 0 ? rest : undefined, removed: refs.length - kept.length };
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
 * A host with no value rules (see MoveHostValueRules) changes nothing.
 */
export function moveValueRecipients(
  recipients: ValueRecipient[],
  host: MoveHost = WAVLAKE_HOST
): { recipients: ValueRecipient[]; outcome: MoveValueOutcome; removed: number; cleared: number } {
  const touched = recipients.filter(r => isHostRecipient(r, host));
  if (touched.length === 0) return { recipients, outcome: 'unchanged', removed: 0, cleared: 0 };
  // The host's own rows (its fee, its node) go. An artist's wallet on a host address is dead once the
  // feed leaves the host, but it is a person's share: the row stays, with no address, and the artist
  // fills it in. Removing it would hand its percentage to someone else (Chad, 2026-12-06).
  const kept = recipients
    .filter(r => !isHostRow(r, host))
    .map(r => (isHostRecipient(r, host) ? { ...r, address: '' } : r));
  const removed = recipients.filter(r => isHostRow(r, host)).length;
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

/** True when two recipient lists pay the same addresses the same splits (a track's key and value are its own). */
function sameSplits(a: ValueRecipient[], b: ValueRecipient[]): boolean {
  return a.length === b.length && a.every((r, i) => r.address === b[i].address && r.split === b[i].split && r.name === b[i].name);
}

/**
 * moveValueRecipients on the channel block and on every track that has its own block. A track block
 * left with no recipient goes back to inheriting the channel block. `value` and `tracks` are set only
 * when they changed. The outcome is the channel's, or else the first changed track's.
 */
export function moveValueBlocks(album: Album, host: MoveHost = WAVLAKE_HOST): {
  value?: ValueBlock;
  tracks?: Album['tracks'];
  outcome: MoveValueOutcome;
  removed: number;
  cleared: number;
} {
  const channel = moveValueRecipients(album.value?.recipients ?? [], host);
  let removed = channel.removed;
  let cleared = channel.cleared;
  let outcome = channel.outcome;
  let anyTrack = false;
  const finalChannel = channel.outcome === 'unchanged' ? album.value?.recipients ?? [] : channel.recipients;
  const tracks = (album.tracks ?? []).map(track => {
    if (!track.overrideValue || !track.value) return track;
    const r = moveValueRecipients(track.value.recipients ?? [], host);
    if (r.outcome === 'unchanged') return track;
    anyTrack = true;
    removed += r.removed;
    cleared += r.cleared;
    if (outcome === 'unchanged') outcome = r.outcome;
    // Empty, or the same as the album block: the track goes back to inheriting, so a later change at the
    // album level reaches it (Chad, 2026-12-06).
    const inherits = r.recipients.length === 0 || sameSplits(r.recipients, finalChannel);
    return { ...track, overrideValue: !inherits, value: { ...track.value, recipients: r.recipients } };
  });
  const result: ReturnType<typeof moveValueBlocks> = { outcome, removed, cleared };
  if (channel.outcome !== 'unchanged') result.value = { ...album.value, recipients: channel.recipients };
  if (anyTrack) result.tracks = tracks;
  return result;
}

/**
 * What in the loaded feed still points to the host. Read live from the editor's feed, so an item
 * turns done by itself when the artist changes the value. The payment items are listed only for a
 * host whose value rules are known.
 */
export function moveChecks(album: Album, host: MoveHost = WAVLAKE_HOST): MoveCheck[] {
  const tracks = album.tracks ?? [];
  const audio = tracks.filter(t => isHostAddress(t.enclosureUrl ?? '', host)).length;
  const art = (isHostAddress(album.imageUrl ?? '', host) ? 1 : 0) + tracks.filter(t => isHostAddress(t.trackArtUrl ?? '', host)).length;
  const ownerDomain = (album.ownerEmail ?? '').trim().toLowerCase().split('@').slice(1).join('@');
  const recipients = album.value?.recipients ?? [];
  const trackBlocks = tracks.filter(t => t.overrideValue).map(t => t.value?.recipients ?? []);
  const hostPayment = valueHasHost(album.value, host) || tracks.some(t => t.overrideValue && valueHasHost(t.value, host));
  const blankWallet = [recipients, ...trackBlocks].some(rs => rs.some(r => !isCommunitySupport(r) && !(r.address ?? '').trim()));
  const noWallet = !hostPayment && (!hasUserRecipients(recipients) || blankWallet);
  // The artist's wallets must add up to 100 minus the MSP and Podcast Index splits (98 with both).
  const walletTotal = recipients.filter(r => !isCommunitySupport(r)).reduce((sum, r) => sum + (Number(r.split) || 0), 0);
  const walletTarget = 100 - recipients.filter(isCommunitySupport).reduce((sum, r) => sum + (Number(r.split) || 0), 0);
  const splits: MoveCheck[] = host.value && hasUserRecipients(recipients) && Math.abs(walletTotal - walletTarget) > 0.001
    ? [{ id: 'splits', label: 'Split total', done: false, note: `Your wallets add up to ${walletTotal}. They must add up to ${walletTarget}.` }]
    : [];
  const payment: MoveCheck[] = !host.value ? [] : [
    noWallet
      ? { id: 'payment', label: 'Your payment address', done: false, note: `Add your own wallet address. The ${host.label} one was removed.` }
      : { id: 'payment', label: `${host.label} payment split`, done: !hostPayment }
  ];
  // Some artists add "(Wavlake)" to their name on purpose, to tell their hosts apart. The item is
  // listed only when the name has the host name in it, and it goes away when the artist removes it.
  const artist: MoveCheck[] = host.namePattern.test(album.author ?? '') ? [{ id: 'artist', label: 'Artist name', done: false }] : [];
  const ownerName: MoveCheck[] = host.namePattern.test(album.ownerName ?? '') ? [{ id: 'ownerName', label: 'Owner name', done: false }] : [];
  return [
    ...artist,
    { id: 'website', label: 'Website', done: !isHostAddress(album.link ?? '', host) },
    ...ownerName,
    { id: 'ownerEmail', label: 'Owner email', done: !host.domains.some(d => isHostOrSubdomain(ownerDomain, d)) },
    ...payment,
    ...splits,
    { id: 'audio', label: 'Audio files', done: audio === 0, count: audio },
    { id: 'art', label: 'Cover art', done: art === 0, count: art }
  ];
}

// ---- Keysend wallets: suggest a Lightning address (Chad, 2026-12-06) ----

/** A node public key: 66 hex characters (compressed). A node-typed row that holds an address is not one. */
const NODE_KEY_RE = /^[0-9a-f]{66}$/i;

/** True for `name@domain.tld`. Spaces around it are ignored. */
export function isLightningAddress(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
}

export interface MoveKeysendWallet {
  /** The node public key. */
  address: string;
  name: string;
  /** How many rows in the channel block and the tracks' own blocks use it. */
  rows: number;
}

const isKeysendRow = (r: ValueRecipient): boolean => r.type === 'node' && NODE_KEY_RE.test(r.address ?? '');

/**
 * The artist's own keysend wallets: each distinct node key in the channel block and in every track block
 * that carries its own. A Lightning address is easier for apps and keeps working when the node moves, so the
 * tour suggests one. It never changes a keysend wallet by itself.
 */
export function findKeysendWallets(album: Album): MoveKeysendWallet[] {
  const found = new Map<string, MoveKeysendWallet>();
  const blocks = [album.value?.recipients ?? [], ...album.tracks.filter(t => t.overrideValue).map(t => t.value?.recipients ?? [])];
  for (const rows of blocks) {
    for (const r of rows) {
      if (!isKeysendRow(r)) continue;
      const key = r.address.toLowerCase();
      const seen = found.get(key);
      if (seen) seen.rows += 1;
      else found.set(key, { address: r.address, name: r.name, rows: 1 });
    }
  }
  return [...found.values()];
}

const withLightningAddress = (rows: ValueRecipient[], nodeKey: string, address: string): ValueRecipient[] =>
  rows.map(r => {
    if (!isKeysendRow(r) || r.address.toLowerCase() !== nodeKey.toLowerCase()) return r;
    const { customKey: _key, customValue: _value, ...rest } = r;
    void _key; void _value;
    return { ...rest, address, type: 'lnaddress' as const };
  });

/**
 * Swaps one node key for a Lightning address in the channel block and in every track block that has it.
 * The row keeps its name and its split. A track block that then equals the channel block inherits it, so a
 * later change at the album level reaches that track. A key that is not there changes nothing.
 */
export function moveKeysendToLightningAddress(
  album: Album,
  nodeKey: string,
  lightningAddress: string
): { value?: ValueBlock; tracks?: Album['tracks'] } {
  const address = lightningAddress.trim();
  const channelRows = album.value?.recipients ?? [];
  const newChannel = withLightningAddress(channelRows, nodeKey, address);
  const channelChanged = newChannel.some((r, i) => r !== channelRows[i]);
  let anyTrack = false;
  const tracks = album.tracks.map(track => {
    if (!track.overrideValue || !track.value) return track;
    const rows = withLightningAddress(track.value.recipients, nodeKey, address);
    if (!rows.some((r, i) => r !== track.value?.recipients[i])) return track;
    anyTrack = true;
    return { ...track, overrideValue: !sameSplits(rows, newChannel), value: { ...track.value, recipients: rows } };
  });
  const result: { value?: ValueBlock; tracks?: Album['tracks'] } = {};
  if (channelChanged) result.value = { ...album.value, recipients: newChannel };
  if (anyTrack) result.tracks = tracks;
  return result;
}

/**
 * The Save window's destinations in the move tour, in this order. The artist hosts the XML, so there is no
 * Host on MSP and the tour does not mention it (Chad, 2026-12-06). Not Local Storage: the tour draft saves
 * itself in the browser. Not the Nostr options: they are a different job from moving a feed.
 */
export const MOVE_SAVE_DESTINATIONS = ['download', 'clipboard', 'podcastIndex'] as const;

/**
 * True while any item of the move checklist is still open. The tour then keeps every notice to the world
 * (podping, Podcast Index) back: until the audio and art addresses change, the feed still points at the host
 * it is leaving. No checklist (a self-hosted feed) is nothing open.
 */
export function moveIssuesOpen(checks: MoveCheck[] | undefined): boolean {
  return !!checks && checks.some(c => !c.done);
}

/** The Save window's destinations in the tour: no Podcast Index submit while items are open. */
export function moveSaveDestinations(issuesOpen: boolean): string[] {
  return MOVE_SAVE_DESTINATIONS.filter(d => !(issuesOpen && d === 'podcastIndex'));
}
