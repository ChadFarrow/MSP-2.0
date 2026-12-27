// From one plain request to an album feed and, when asked, the artist (publisher) feed that
// lists it. The core of POST /api/v1/build-feed: pure, no network, no storage.
//
// Every feed rule here is the editor's own code: the generators, the Save gate and the
// "Should fix" rules (feedChecks.ts), the split rules (types/feed.ts). What this file adds
// is the way from a request field to those rules and back to the field, plus the checks
// that only a caller with no screen needs. A new feed rule belongs in the editor's module.
// docs/claude/build-feed-api.md.
import type { Album, Person, PersonGroup, PublisherFeed, Track, ValueRecipient } from '../types/feed.js';
import {
  createEmptyAlbum, createEmptyPublisherFeed, createEmptyRemoteItem, createEmptyTrack,
  createSupportRecipients, DEFAULT_TRANSCRIPT_TYPE, isCommunitySupport, PERSON_ROLES, SPLIT_TOTAL, TRANSCRIPT_TYPES, withRecipientAdded
} from '../types/feed.js';
import { detectAddressType, isLightningAddress } from './addressUtils.js';
import { getAudioMimeType, secondsToHHMMSS } from './audioUtils.js';
import { BUILD_FEED_SCHEMA, type BuildFeedDraft, type CreditDraft, type SplitDraft } from './buildFeedRequest.js';
import { formatRFC822Date } from './dateUtils.js';
import { getSaveBlockers, getShouldFixIssues, isUuidGuid, linkIssues, urlIssues, type FeedIssue, type FeedSnapshot, type IssueCode } from './feedChecks.js';
import { fieldLabel, missingField, readShape, type FieldIssue } from './jsonShape.js';
import { collectLinkTargets, type LinkResult, type LinkTarget } from './linkCheck.js';
import { CREATOR_REL, SUBJECT_REL } from './location.js';
import { linkPublisher, sameGuid, urlKey } from './publisherParties.js';
import { getFeedUrlError } from './urlValidation.js';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator.js';

/** What MSP read from an audio file. null: it could not be read. */
export interface FileFacts {
  bytes: number | null;
  seconds: number | null;
}

export interface BuildFeedRequest {
  draft: BuildFeedDraft;
  errors: FieldIssue[];
  warnings: FieldIssue[];
}

export interface BuiltFeeds {
  albumFeed: { guid: string; xml: string };
  artistFeed?: { guid: string; xml: string };
  tracks: { title: string; guid: string; publishedAt: string }[];
}

export type BuildFeedResult =
  | { ok: false; errors: FieldIssue[] }
  | { ok: true; feeds: BuiltFeeds; warnings: FieldIssue[]; album: Album; artistFeed: PublisherFeed | null };

/** The editor's codes have hyphens. The API has one style: guid_in_use, track_missing_title. */
const apiCode = (code: IssueCode): string => code.replaceAll('-', '_');

// "Should fix" in the editor, where a person sees the panel and the field. A caller with no
// screen would publish it, and the song would not play or would vanish from the app.
const RAISED: ReadonlySet<IssueCode> = new Set<IssueCode>(['url-whitespace', 'url-scheme', 'guid-duplicate']);
const isError = (issue: FeedIssue) => issue.level === 'must' || RAISED.has(issue.code);

/** One issue per field for errors (the first says enough), one per field and code for warnings. */
const unique = (issues: FieldIssue[], key: (issue: FieldIssue) => string): FieldIssue[] => {
  const seen = new Set<string>();
  return issues.filter(issue => !seen.has(key(issue)) && seen.add(key(issue)));
};
const uniqueErrors = (issues: FieldIssue[]) => unique(issues, issue => issue.field || issue.message);
const uniqueWarnings = (issues: FieldIssue[]) => unique(issues, issue => `${issue.field} ${issue.code}`);

// --- The request ---------------------------------------------------------------

type Address = { field: string; url: string | undefined; isFeed?: boolean };

const creditAddresses = (path: string, credits: CreditDraft[] | undefined): Address[] => (credits ?? []).flatMap((credit, i) => [
  { field: `${path}[${i}].website`, url: credit.website },
  { field: `${path}[${i}].photoUrl`, url: credit.photoUrl }
]);

/** Every address that goes into a feed. One that is not here gets no check. */
const webAddresses = ({ artist, album, otherAlbums, tracks }: BuildFeedDraft): Address[] => [
  { field: 'artist.website', url: artist?.website },
  { field: 'artist.photoUrl', url: artist?.photoUrl },
  { field: 'album.coverUrl', url: album?.coverUrl },
  { field: 'album.feedUrl', url: album?.feedUrl, isFeed: true },
  { field: 'album.artistFeedUrl', url: album?.artistFeedUrl, isFeed: true },
  ...(otherAlbums ?? []).map((other, i) => ({ field: `otherAlbums[${i}].feedUrl`, url: other.feedUrl, isFeed: true })),
  ...(album?.funding ?? []).map((link, i) => ({ field: `album.funding[${i}].url`, url: link.url })),
  ...(album?.extraImages ?? []).map((image, i) => ({ field: `album.extraImages[${i}].url`, url: image.url })),
  ...creditAddresses('album.credits', album?.credits),
  ...(tracks ?? []).flatMap((track, i) => [
    { field: `tracks[${i}].mp3Url`, url: track.mp3Url },
    { field: `tracks[${i}].artUrl`, url: track.artUrl },
    { field: `tracks[${i}].lyricsUrl`, url: track.lyricsUrl },
    ...creditAddresses(`tracks[${i}].credits`, track.credits)
  ])
];

/** Every Lightning address of the request, with its field. */
export const lightningAddresses = ({ artist, splits, tracks }: BuildFeedDraft): { field: string; address: string }[] => [
  { field: 'artist.lightningAddress', address: artist?.lightningAddress },
  ...[{ path: 'splits', splits }, ...(tracks ?? []).map((track, i) => ({ path: `tracks[${i}].splits`, splits: track.splits }))]
    .flatMap(list => (list.splits ?? []).map((split, i) => ({ field: `${list.path}[${i}].lightningAddress`, address: split.lightningAddress })))
].filter((entry): entry is { field: string; address: string } => !!entry.address);

function checkAddress({ field, url, isFeed }: Address, errors: FieldIssue[], warnings: FieldIssue[]): void {
  if (!url) return;
  const label = fieldLabel(BUILD_FEED_SCHEMA, field);
  for (const issue of urlIssues(url, label, 'feed')) {
    (isError(issue) ? errors : warnings).push({ field, code: apiCode(issue.code), message: issue.message });
    if (isError(issue)) return;
  }
  const feedError = isFeed ? getFeedUrlError(url) : null;
  if (feedError) {
    errors.push({ field, code: 'bad_feed_address', message: `${label}: ${feedError}` });
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    errors.push({ field, code: 'bad_address', message: `${label} is not a complete web address.` });
    return;
  }
  // It would stand in a public feed, and Node's fetch would send it as a login.
  if (parsed.username || parsed.password) {
    errors.push({ field, code: 'address_with_password', message: `${label} has a user name or password in it. A feed is public: use an address without one.` });
  }
}

function checkLightningAddress(field: string, address: string, errors: FieldIssue[]): void {
  if (isLightningAddress(address)) return;
  errors.push({
    field, code: 'bad_lightning_address',
    message: `${fieldLabel(BUILD_FEED_SCHEMA, field)} "${address.slice(0, 80)}" is not a Lightning address. It has the form name@example.com.`
  });
}

/** Read the request and check the form of every part. Nothing is fetched. */
export function readBuildFeedRequest(body: unknown): BuildFeedRequest {
  const { value, issues } = readShape(body, BUILD_FEED_SCHEMA);
  const draft = value as BuildFeedDraft;
  const errors = [...issues];
  const warnings: FieldIssue[] = [];

  webAddresses(draft).forEach(address => checkAddress(address, errors, warnings));
  lightningAddresses(draft).forEach(({ field, address }) => checkLightningAddress(field, address, errors));

  if (draft.album?.artistFeedUrl) {
    if (draft.album.artistGuid === undefined) errors.push(missingField(BUILD_FEED_SCHEMA, 'album.artistGuid'));
  } else if (draft.album?.artistGuid || draft.otherAlbums?.length) {
    warnings.push({
      field: 'album.artistFeedUrl', code: 'no_artist_feed',
      message: 'MSP did not build an artist feed, because album.artistFeedUrl is missing. So the album has no link to the artist, and otherAlbums is not used.'
    });
  }
  return { draft, errors: uniqueErrors(errors), warnings };
}

/** The audio files to read: the ones whose size or duration the caller did not send. */
export function filesToRead({ draft, errors }: BuildFeedRequest): string[] {
  const bad = new Set(errors.map(issue => issue.field));
  return [...new Set((draft.tracks ?? []).flatMap((track, i) =>
    track.mp3Url && !bad.has(`tracks[${i}].mp3Url`) && (track.lengthBytes === undefined || track.durationSeconds === undefined)
      ? [track.mp3Url] : []))];
}

// --- The splits ------------------------------------------------------------------

const payee = (name: string, address: string, split: number): ValueRecipient => ({ name, address, split, type: detectAddressType(address) });
const addressKey = (address: string) => address.toLowerCase();

/** The support recipient that a split of the caller pays, if it pays one. */
const supportOf = (split: ValueRecipient): ValueRecipient | undefined =>
  createSupportRecipients().find(support =>
    addressKey(support.address) === addressKey(split.address) || (isCommunitySupport(split) && support.name === split.name));

interface Splits {
  recipients: ValueRecipient[];
  errors: FieldIssue[];
  warnings: FieldIssue[];
}

/**
 * The recipients of a value block, by the editor's rule: the first payee brings 1% for
 * MSP 2.0 and 1% for Podcast Index, once. The named splits get their percent and the artist
 * gets the rest. A caller that names a support address itself sets its percent and does not
 * get a second one. `song` is the index of a song with splits of its own.
 */
function buildSplits(artist: BuildFeedDraft['artist'], draftSplits: SplitDraft[] | undefined, song?: number): Splits {
  const path = song === undefined ? 'splits' : `tracks[${song}].splits`;
  const prefix = song === undefined ? '' : `Song ${song + 1}: `;
  const errors: FieldIssue[] = [];
  const warnings: FieldIssue[] = [];
  const splits = (draftSplits ?? []).flatMap((split, i) =>
    split.lightningAddress && split.split ? [{ i, ...payee(split.name ?? '', split.lightningAddress, split.split) }] : []);

  const seen = new Set<string>();
  for (const split of splits) {
    const field = `${path}[${split.i}].lightningAddress`;
    if (artist?.lightningAddress && addressKey(split.address) === addressKey(artist.lightningAddress)) {
      errors.push({ field, code: 'split_is_artist', message: `${prefix}Split ${split.i + 1} is the address of the artist. Take it out: the artist gets the rest of the 100%.` });
    }
    const key = addressKey(supportOf(split)?.address ?? split.address);
    if (seen.has(key)) errors.push({ field, code: 'split_twice', message: `${prefix}Split ${split.i + 1} is an address that another split has too. Send one split with the total percent.` });
    seen.add(key);
  }

  const others = splits.filter(split => !supportOf(split));
  let recipients: ValueRecipient[] = [];
  if (artist?.lightningAddress) recipients = withRecipientAdded(recipients, payee(artist.name ?? '', artist.lightningAddress, 0));
  for (const { name, address, split } of others) recipients = withRecipientAdded(recipients, payee(name, address, split));
  if (recipients.length === 0) {
    if (splits.length > 0) {
      errors.push({ field: song === undefined ? 'artist.lightningAddress' : path, code: 'no_payee', message: `${prefix}The splits pay only MSP 2.0 and Podcast Index. Send the Lightning address of the artist.` });
    }
    return { recipients, errors, warnings };
  }
  recipients = recipients.map(recipient => {
    const own = isCommunitySupport(recipient) && splits.find(split => supportOf(split)?.address === recipient.address);
    return own ? { ...recipient, split: own.split } : recipient;
  });

  const total = recipients.reduce((sum, recipient) => sum + recipient.split, 0);
  if (artist?.lightningAddress) recipients[0] = { ...recipients[0], split: SPLIT_TOTAL - total };
  const support = recipients.filter(isCommunitySupport).reduce((sum, recipient) => sum + recipient.split, 0);
  if (total > SPLIT_TOTAL || (artist?.lightningAddress && total === SPLIT_TOTAL)) {
    errors.push({
      field: path, code: total > SPLIT_TOTAL ? 'splits_over_100' : 'splits_leave_nothing',
      message: `${prefix}The splits add up to ${total - support}%. MSP 2.0 and Podcast Index get ${support}% together` +
        (artist?.lightningAddress ? `, and the artist gets the rest. So the other people can have ${Math.max(0, SPLIT_TOTAL - support - 1)}% at most.`
          : `, so the other people can have ${Math.max(0, SPLIT_TOTAL - support)}% at most.`)
    });
  } else if (!artist?.lightningAddress && total < SPLIT_TOTAL) {
    warnings.push({
      field: path, code: 'splits_under_100',
      message: `${prefix}The splits add up to ${total}% with MSP 2.0 and Podcast Index. Apps share each payment in proportion, so each person gets more than the percent here. Send the Lightning address of the artist to give the artist the rest.`
    });
  }
  return { recipients, errors, warnings };
}

// --- The people and the lyrics -----------------------------------------------------

const roleGroup = (role: string): PersonGroup =>
  (Object.keys(PERSON_ROLES) as PersonGroup[]).find(group => PERSON_ROLES[group].some(known => known.value === role)) ?? 'music';

const buildPersons = (credits: CreditDraft[] | undefined): Person[] => (credits ?? []).map(({ name, roles, website, photoUrl, npub }) => ({
  name: name ?? '', href: website ?? '', img: photoUrl ?? '', npub: npub ?? '',
  roles: (roles ?? []).flatMap(role => (role ? [{ group: roleGroup(role), role }] : []))
}));

/** The type of a lyrics file by the end of its address, or null. The labels of the editor's list name it: "WebVTT (.vtt)". */
function lyricsType(url: string): string | null {
  const [ending] = /\.\w+$/.exec(url.replace(/[?#].*$/, '')) ?? [];
  return (ending && TRANSCRIPT_TYPES.find(({ label }) => label.endsWith(`(${ending.toLowerCase()})`))?.value) || null;
}

// --- The feeds --------------------------------------------------------------------

/** Two feeds with one GUID, or two GUIDs at one address: one of the values is from another feed. */
function checkFeedIdentities(
  { album, otherAlbums }: BuildFeedDraft
): { errors: FieldIssue[]; others: NonNullable<BuildFeedDraft['otherAlbums']> } {
  const errors: FieldIssue[] = [];
  const feeds = [
    { name: 'This album', path: 'album.', guidField: 'guid', urlField: 'feedUrl', guid: album?.guid, url: album?.feedUrl },
    ...(album?.artistFeedUrl ? [{ name: 'The artist feed', path: 'album.', guidField: 'artistGuid', urlField: 'artistFeedUrl', guid: album.artistGuid, url: album.artistFeedUrl }] : []),
    ...(otherAlbums ?? []).map((other, i) => ({ name: `Other album ${i + 1}`, path: `otherAlbums[${i}].`, guidField: 'guid', urlField: 'feedUrl', guid: other.guid, url: other.feedUrl }))
  ];
  const repeats = new Set<string>();
  feeds.forEach((b, j) => feeds.slice(0, j).forEach(a => {
    const oneGuid = sameGuid(a.guid ?? undefined, b.guid ?? undefined);
    const oneAddress = !!a.url && urlKey(a.url) === urlKey(b.url);
    if (!oneGuid && !oneAddress) return;
    // An agent that sends the whole list of albums names this one too: it is listed once.
    if (oneGuid && oneAddress && b.path !== 'album.' && a.guidField === 'guid') {
      repeats.add(b.path);
      return;
    }
    errors.push(oneGuid
      ? { field: b.path + b.guidField, code: 'guid_twice', message: `${a.name} and "${b.name}" have the same GUID. Every feed has its own GUID, so one of the two is from the wrong feed.` }
      : { field: b.path + b.urlField, code: 'address_twice', message: `${a.name} and "${b.name}" have the same feed address, but not the same GUID. Is it one album? Then send its GUID in album.guid. Are they two? Then each feed needs its own address.` });
  }));
  return { errors, others: (otherAlbums ?? []).filter((_, i) => !repeats.has(`otherAlbums[${i}].`)) };
}

/** Whole seconds, because an RSS date has no fraction: the date in the answer is the date in the feed. */
const wholeSecond = (date: Date) => new Date(Math.floor(date.getTime() / 1000) * 1000);
const isoDate = (date: Date) => date.toISOString().replace('.000Z', 'Z');

/** null for a day that does not exist, such as 2026-02-31, which Date turns into March 3. */
function readDate(value: string): Date | null {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const date = new Date(value);
  const realDay = new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day;
  return realDay && !Number.isNaN(date.getTime()) ? wholeSecond(date) : null;
}

const ALBUM_FIELDS: Partial<Record<IssueCode, string>> = {
  'missing-author': 'artist.name',
  'missing-title': 'album.title',
  'missing-description': 'album.description',
  'missing-image': 'album.coverUrl',
  'missing-language': 'album.language',
  'missing-guid': 'album.guid',
  'recipient-split': 'splits',
  'channel-link-missing': 'artist.website'
};
const ARTIST_FIELDS: Partial<Record<IssueCode, string>> = {
  'missing-author': 'artist.name',
  'missing-title': 'artist.name',
  'missing-description': 'artist.bio',
  'missing-guid': 'album.artistGuid',
  'recipient-split': 'artist.lightningAddress',
  'channel-link-missing': 'artist.website',
  'catalog-missing-guid': 'otherAlbums',
  'publisher-item-platform': 'otherAlbums'
};
const TRACK_FIELDS: Partial<Record<IssueCode, string>> = {
  'track-missing-title': 'title',
  'track-missing-url': 'mp3Url',
  'track-missing-size': 'lengthBytes',
  'track-missing-duration': 'durationSeconds',
  'recipient-split': 'splits',
  'guid-duplicate': 'guid'
};

/** An issue of the editor, at the field of the request that it is about. */
function atField(issue: FeedIssue, feed: FeedSnapshot): FieldIssue {
  const isArtist = feed.feedType === 'publisher';
  const code = apiCode(issue.code);

  const index = issue.trackId ? feed.album.tracks.findIndex(track => track.id === issue.trackId) : -1;
  if (index >= 0) {
    const name = TRACK_FIELDS[issue.code];
    const field = `tracks[${index}]${name && `.${name}`}`;
    const song = `Song ${index + 1}: `;
    if (issue.code === 'track-missing-size') {
      return { field, code: 'size_not_read', message: `${song}MSP could not read the size of the audio file. Check that the file is online, or send lengthBytes, the size of the file in bytes.` };
    }
    if (issue.code === 'track-missing-duration') {
      return { field, code: 'duration_not_read', message: `${song}MSP could not read the length of the song from the audio file. Send durationSeconds, the length in seconds.` };
    }
    if (issue.code.startsWith('track-missing-')) return missingField(BUILD_FEED_SCHEMA, field);
    return { field, code, message: song + issue.message };
  }

  const field = (isArtist ? ARTIST_FIELDS : ALBUM_FIELDS)[issue.code] ?? '';
  if (issue.code.startsWith('missing-') && field) return missingField(BUILD_FEED_SCHEMA, field);
  return { field, code, message: issue.message };
}

const snapshots = (album: Album, artistFeed: PublisherFeed | null): FeedSnapshot[] => [
  { feedType: 'album', album, publisherFeed: null },
  ...(artistFeed ? [{ feedType: 'publisher' as const, album, publisherFeed: artistFeed }] : [])
];

/**
 * Build the feeds, or say everything that is wrong. `files` has what was read from the files
 * that filesToRead() names.
 */
export function buildFeeds(
  request: BuildFeedRequest,
  files: ReadonlyMap<string, FileFacts> = new Map(),
  now: Date = new Date()
): BuildFeedResult {
  const { draft } = request;
  const { artist, album: albumDraft } = draft;
  const errors = [...request.errors];
  const warnings = [...request.warnings];
  const today = wholeSecond(now);
  const albumSplits = buildSplits(artist, draft.splits);

  const tracks: Track[] = (draft.tracks ?? []).map((song, i) => {
    const at = `tracks[${i}]`;
    const read = song.mp3Url ? files.get(song.mp3Url) : undefined;
    const bytes = song.lengthBytes ?? read?.bytes;
    const seconds = song.durationSeconds ?? read?.seconds;
    const date = song.publishedAt ? readDate(song.publishedAt) : today;
    if (!date) errors.push({ field: `${at}.publishedAt`, code: 'bad_format', message: `Song ${i + 1}: Publish date "${song.publishedAt}" is not a real date.` });
    if (date && date > today) {
      warnings.push({ field: `${at}.publishedAt`, code: 'published_in_future', message: `Song ${i + 1}: The publish date is in the future. Podcast Index hides the song until then.` });
    }
    if (song.guid && song.publishedAt === null) {
      warnings.push({ field: `${at}.publishedAt`, code: 'new_date', message: `Song ${i + 1}: The song has a GUID but no date, so it gets the date of today. Was it in the feed before? Then send its date.` });
    }
    if (song.guid && albumDraft?.guid === null) {
      warnings.push({ field: `${at}.guid`, code: 'guid_in_new_album', message: `Song ${i + 1}: The album is new, but the song has a GUID. Is the GUID from another album? Then send null, or apps mix up the two songs.` });
    }
    if (song.lyricsUrl && !lyricsType(song.lyricsUrl)) {
      warnings.push({ field: `${at}.lyricsUrl`, code: 'lyrics_type_unknown', message: `Song ${i + 1}: MSP knows the type of a lyrics file by the end of its address, and this one has no known end. The feed says SubRip (.srt). Is it another type? Then rename the file, for example to end in .vtt.` });
    }
    const songSplits = song.splits && buildSplits(artist, song.splits, i);
    if (songSplits) {
      errors.push(...songSplits.errors);
      warnings.push(...songSplits.warnings);
      if (songSplits.recipients.length === 0 && albumSplits.recipients.length > 0) {
        errors.push({ field: `${at}.splits`, code: 'no_payee', message: `Song ${i + 1}: With an empty list nobody gets a payment for this song. Send the Lightning address of the artist, or leave out the splits of the song to use the ones of the album.` });
      }
    }
    return {
      ...createEmptyTrack(i + 1),
      title: song.title ?? '',
      guid: song.guid || crypto.randomUUID(),
      pubDate: formatRFC822Date(date ?? today),
      enclosureUrl: song.mp3Url ?? '',
      enclosureType: getAudioMimeType(song.mp3Url ?? ''),
      enclosureLength: bytes ? String(bytes) : '',
      enclosureLengthGuess: false,
      duration: seconds ? secondsToHHMMSS(Math.round(seconds)) : '',
      description: song.description ?? '',
      trackArtUrl: song.artUrl ?? '',
      explicit: song.explicit ?? false,
      ...(song.lyricsUrl ? { transcriptUrl: song.lyricsUrl, transcriptType: lyricsType(song.lyricsUrl) ?? DEFAULT_TRANSCRIPT_TYPE } : {}),
      ...(song.credits ? { overridePersons: true, persons: buildPersons(song.credits) } : {}),
      ...(songSplits ? { overrideValue: true, value: { ...createEmptyAlbum().value, recipients: songSplits.recipients } } : {})
    };
  });
  tracks.forEach((track, i) => {
    const first = tracks.findIndex(other => other.enclosureUrl === track.enclosureUrl);
    if (track.enclosureUrl && first < i) {
      warnings.push({ field: `tracks[${i}].mp3Url`, code: 'same_file', message: `Song ${i + 1} has the same audio file as Song ${first + 1}. Check that each song has its own file.` });
    }
  });

  const identities = checkFeedIdentities(draft);
  errors.push(...albumSplits.errors, ...identities.errors);
  warnings.push(...albumSplits.warnings);
  for (const [field, guid] of [['album.guid', albumDraft?.guid], ['album.artistGuid', albumDraft?.artistFeedUrl && albumDraft.artistGuid]]) {
    if (field && guid && !isUuidGuid(guid)) {
      warnings.push({ field, code: 'guid_not_uuid', message: `${fieldLabel(BUILD_FEED_SCHEMA, field)} is not a UUID, the usual form of a feed GUID. Check that it is complete.` });
    }
  }

  // The oldest song dates both feeds, so a second build gives the same date again.
  const pubDate = formatRFC822Date(new Date(Math.min(today.getTime(), ...tracks.map(track => Date.parse(track.pubDate)))));
  const shared = {
    author: artist?.name ?? '',
    link: artist?.website ?? '',
    language: albumDraft?.language ?? 'en',
    ownerName: artist?.email ? artist.name ?? '' : '',
    ownerEmail: artist?.email ?? '',
    pubDate,
    lastBuildDate: formatRFC822Date(today)
  };
  const emptyAlbum = createEmptyAlbum();
  const album: Album = {
    ...emptyAlbum,
    ...shared,
    title: albumDraft?.title ?? '',
    description: albumDraft?.description ?? '',
    imageUrl: albumDraft?.coverUrl ?? '',
    podcastGuid: albumDraft?.guid || emptyAlbum.podcastGuid,
    artistNpub: artist?.npub,
    explicit: albumDraft?.explicit ?? false,
    keywords: albumDraft?.keywords ?? '',
    locations: [{ text: albumDraft?.location ?? '', rel: CREATOR_REL }, { text: albumDraft?.locationAbout ?? '', rel: SUBJECT_REL }].filter(place => place.text),
    funding: (albumDraft?.funding ?? []).map(({ url, text }) => ({ url: url ?? '', text: text ?? '' })),
    podcastImages: (albumDraft?.extraImages ?? []).map(({ url, purpose, alt }) => ({ href: url ?? '', purpose, alt })),
    persons: buildPersons(albumDraft?.credits),
    value: { ...emptyAlbum.value, recipients: albumSplits.recipients },
    tracks
  };

  let artistFeed: PublisherFeed | null = null;
  if (albumDraft?.artistFeedUrl) {
    const empty = createEmptyPublisherFeed();
    artistFeed = {
      ...empty,
      ...shared,
      title: shared.author,
      description: artist?.bio ?? '',
      imageUrl: artist?.photoUrl ?? '',
      podcastGuid: albumDraft.artistGuid || empty.podcastGuid,
      value: { ...empty.value, recipients: buildSplits(artist, []).recipients },
      sourceUrl: albumDraft.artistFeedUrl,
      remoteItems: [
        { ...createEmptyRemoteItem(), feedGuid: album.podcastGuid, feedUrl: albumDraft.feedUrl, title: album.title, image: album.imageUrl },
        ...identities.others.map(other => ({ ...createEmptyRemoteItem(), feedGuid: other.guid ?? '', feedUrl: other.feedUrl }))
      ]
    };
    Object.assign(album, linkPublisher(album, { feedGuid: artistFeed.podcastGuid, feedUrl: albumDraft.artistFeedUrl }));
  }

  for (const feed of snapshots(album, artistFeed)) {
    for (const issue of [...getSaveBlockers(feed, 'publish'), ...getShouldFixIssues(feed)]) {
      // checkAddress() has asked the same rule about every address, and it knows the field.
      if (issue.code.startsWith('url-')) continue;
      (isError(issue) ? errors : warnings).push(atField(issue, feed));
    }
  }
  if (errors.length > 0) return { ok: false, errors: uniqueErrors(errors) };

  return {
    ok: true,
    album,
    artistFeed,
    warnings: uniqueWarnings(warnings),
    feeds: {
      albumFeed: { guid: album.podcastGuid, xml: generateRssFeed(album) },
      ...(artistFeed ? { artistFeed: { guid: artistFeed.podcastGuid, xml: generatePublisherRssFeed(artistFeed) } } : {}),
      tracks: tracks.map(track => ({ title: track.title, guid: track.guid, publishedAt: isoDate(new Date(track.pubDate)) }))
    }
  };
}

// --- The pictures -------------------------------------------------------------------

/** The pictures of the feeds, for the caller to load. */
export function imagesOf(album: Album, artistFeed: PublisherFeed | null): string[] {
  return [...new Set(snapshots(album, artistFeed).flatMap(collectLinkTargets).filter(target => target.kind === 'image').map(target => target.url))];
}

function imageField({ url, roles, trackIds }: LinkTarget, { feedType, album }: FeedSnapshot): string {
  if (roles.includes('artwork')) return feedType === 'publisher' ? 'artist.photoUrl' : 'album.coverUrl';
  if (roles.includes('trackArt')) return `tracks[${album.tracks.findIndex(track => track.id === trackIds[0])}].artUrl`;
  return `album.extraImages[${(album.podcastImages ?? []).findIndex(image => image.href === url)}].url`;
}

/** The editor's rules for a picture: it loads, and a cover is square and of the size that apps want. */
export function imageWarnings(album: Album, artistFeed: PublisherFeed | null, results: Record<string, LinkResult>): FieldIssue[] {
  return snapshots(album, artistFeed).flatMap(feed =>
    collectLinkTargets(feed).filter(target => target.kind === 'image').flatMap(target =>
      linkIssues([target], results, feed).map(issue => {
        const field = imageField(target, feed);
        const message = issue.code === 'link-broken' ? 'MSP could not load the picture at this address. Check that the file is online. If it is not, apps cannot show it.' : issue.message;
        const [song] = /^tracks\[\d+\]/.exec(field) ?? [];
        return { field, code: apiCode(issue.code), message: `${song ? `${fieldLabel(BUILD_FEED_SCHEMA, field)}: ` : ''}${message}` };
      })));
}
