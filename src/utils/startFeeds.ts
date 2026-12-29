// The first release setup (/start): the answers of the six pages, and the two feeds
// made from them. Design: docs/superpowers/specs/2026-12-21-first-release-setup-design.md.
//
// This module adds no feed rule of its own. The feeds come from the editor's own
// factories, link and split helpers and generators, and feedChecks.ts judges them
// (startFeeds.test.ts holds that against every complete draft).
import {
  COMMUNITY_SUPPORT_RECIPIENTS, createEmptyAlbum, createEmptyPublisherFeed, createEmptyRemoteItem,
  createEmptyTrack, createSupportRecipients, LANGUAGES,
  type Album, type PublisherFeed, type ValueRecipient
} from '../types/feed';
import { isLightningAddress } from './addressUtils';
import { ESTIMATED_BYTES_PER_SECOND, getAudioMimeType, hhmmssToSeconds, secondsToHHMMSS } from './audioUtils';
import { formatRFC822Date } from './dateUtils';
import { feedFileName } from './downloadName';
import { getShouldFixIssues, isUuidGuid, type IssueCode } from './feedChecks';
import { linkPublisher } from './publisherParties';
import { getFeedUrlError, normalizeFeedUrl } from './urlValidation';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';

export const START_STEPS = ['need', 'you', 'music', 'support', 'check', 'online'] as const;
export type StartStep = (typeof START_STEPS)[number];

/** Somebody who gets a part of each Lightning payment. */
export interface Sharer {
  id: string;
  name: string;
  address: string;
  /** As typed. stepProblems() accepts whole numbers only. */
  percent: string;
}

/** The size of a file that nobody could read. Not measured again: a late success would date the files again after their upload. */
export const UNREAD_SIZE = 'unread';

/** Were the music apps told of a feed? `unsure`: yes, but MSP could not read the file first, or Podcast Index did not take it. */
export type Told = 'no' | 'yes' | 'unsure';

/** One song of the release. */
export interface StartSong {
  /** Made once, with the song: a second download is never a second song. */
  guid: string;
  title: string;
  mp3Url: string;
  duration: string;
  /** In bytes, or UNREAD_SIZE. Without a number the feed gets an estimate, marked as a guess. */
  fileSize: string;
  explicit: boolean;
  /** Only on an album: the song's own cover. Empty: the cover of the album. */
  coverUrl: string;
  /** Only on an album: who gets a share of this song. Null: the same people as on the album. */
  sharers: Sharer[] | null;
}

export interface StartDraft {
  version: 2;
  step: StartStep;
  // Made once, when the draft starts: a second download is never a second release.
  releaseFeedGuid: string;
  artistFeedGuid: string;
  publishedAt: string;
  /** The last change of the two files: their lastBuildDate, which tells an old upload from the new one. */
  changedAt: string;
  artistName: string;
  artistText: string;
  photoUrl: string;
  website: string;
  kind: '' | 'song' | 'album';
  /** A single has the title of its song. */
  albumTitle: string;
  coverUrl: string;
  releaseText: string;
  /** Never empty. A single uses only the first; the others wait for a change of mind. */
  songs: StartSong[];
  /** The name that the song or album file was downloaded with. It stays, or a corrected title would put a second copy online. */
  releaseFile: string;
  language: string;
  supportUrl: string;
  lightningAddress: string;
  /** Of the release alone, in place of the two above, which the artist page keeps (/add). '' is none. */
  ownSupportUrl?: string;
  ownLightningAddress?: string;
  sharers: Sharer[];
  /** Does the artist know the folder of the two files, or get an address after the upload? */
  place: '' | 'folder' | 'later';
  folderUrl: string;
  /** Typed on the last page when `place` is 'later'. Never in the files: they are online by then. */
  releaseFeedUrl: string;
  artistFeedUrl: string;
  told: { release: Told; artist: Told };
}

const TEXT_FIELDS = [
  'artistName', 'artistText', 'photoUrl', 'website', 'albumTitle', 'coverUrl', 'releaseText',
  'releaseFile', 'supportUrl', 'lightningAddress', 'folderUrl', 'releaseFeedUrl', 'artistFeedUrl'
] as const satisfies readonly (keyof StartDraft)[];
const SONG_TEXT_FIELDS = ['title', 'mp3Url', 'duration', 'fileSize', 'coverUrl'] as const satisfies readonly (keyof StartSong)[];

const SPLIT_TOTAL = 100;
const SUPPORT_SHARE = createSupportRecipients().reduce((sum, recipient) => sum + recipient.split, 0);
/** What the artist can give to other people: they always keep 1% themselves. */
const MOST_SHARED = SPLIT_TOTAL - SUPPORT_SHARE - 1;

export const ARTIST_FILE_NAME = 'artist-page.xml';

/** The editor's language for a browser language such as "de-AT", else English. */
function feedLanguage(browserLanguage: string | undefined): string {
  const code = browserLanguage?.toLowerCase().split('-')[0];
  return LANGUAGES.some(({ value }) => value === code) ? code! : 'en';
}

export const createStartSong = (): StartSong =>
  ({ guid: crypto.randomUUID(), title: '', mp3Url: '', duration: '', fileSize: '', explicit: false, coverUrl: '', sharers: null });

export function createStartDraft(browserLanguage?: string, now = new Date()): StartDraft {
  const date = formatRFC822Date(now);
  return {
    version: 2,
    step: 'need',
    releaseFeedGuid: crypto.randomUUID(),
    artistFeedGuid: crypto.randomUUID(),
    publishedAt: date,
    changedAt: date,
    artistName: '', artistText: '', photoUrl: '', website: '',
    kind: '', albumTitle: '', coverUrl: '', releaseText: '',
    songs: [createStartSong()],
    releaseFile: '',
    language: feedLanguage(browserLanguage),
    supportUrl: '', lightningAddress: '',
    sharers: [],
    place: '',
    folderUrl: '', releaseFeedUrl: '', artistFeedUrl: '',
    told: { release: 'no', artist: 'no' }
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const readTold = (value: unknown): Told => (value === 'yes' || value === 'unsure' ? value : 'no');
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const readSharers = (value: unknown): Sharer[] =>
  (Array.isArray(value) ? value : []).filter(isRecord).flatMap(({ id, name, address, percent }) =>
    [id, name, address, percent].every(part => typeof part === 'string') && id
      ? [{ id: text(id), name: text(name), address: text(address), percent: text(percent) }]
      : []);

function readSongs(value: unknown): StartSong[] {
  return (Array.isArray(value) ? value : []).filter(isRecord).filter(song => isUuidGuid(text(song.guid))).map(stored => {
    const song = { ...createStartSong(), guid: text(stored.guid), explicit: stored.explicit === true };
    for (const field of SONG_TEXT_FIELDS) song[field] = text(stored[field]);
    return { ...song, sharers: Array.isArray(stored.sharers) ? readSharers(stored.sharers) : null };
  });
}

/**
 * A draft from storage, or null when it is none. Without its GUIDs and dates it could
 * not make the same files again, so such a draft is no draft; any other damaged field
 * reads as empty, and its page asks for it again.
 */
export function readStartDraft(stored: unknown): StartDraft | null {
  if (!isRecord(stored) || stored.version !== 2) return null;
  const { releaseFeedGuid, artistFeedGuid, publishedAt, changedAt } = stored;
  const songs = readSongs(stored.songs);
  if (![releaseFeedGuid, artistFeedGuid].every(guid => isUuidGuid(text(guid))) || songs.length === 0) return null;
  if (![publishedAt, changedAt].every(date => Number.isFinite(Date.parse(text(date))))) return null;
  const told = isRecord(stored.told) ? stored.told : {};
  const draft: StartDraft = {
    ...createStartDraft(text(stored.language)),
    releaseFeedGuid: text(releaseFeedGuid),
    artistFeedGuid: text(artistFeedGuid),
    publishedAt: text(publishedAt),
    changedAt: text(changedAt),
    step: START_STEPS.find(step => step === stored.step) ?? 'need',
    kind: stored.kind === 'song' || stored.kind === 'album' ? stored.kind : '',
    songs,
    place: stored.place === 'folder' || stored.place === 'later' ? stored.place : '',
    sharers: readSharers(stored.sharers),
    told: { release: readTold(told.release), artist: readTold(told.artist) }
  };
  for (const field of TEXT_FIELDS) draft[field] = text(stored[field]);
  for (const field of ['ownSupportUrl', 'ownLightningAddress'] as const) if (typeof stored[field] === 'string') draft[field] = stored[field];
  return draft;
}

/** The two files as they are now, to see if a change reaches them. */
function fileText(draft: StartDraft): string {
  const { releaseXml, artistXml } = buildStartFeeds(draft);
  return releaseXml + artistXml;
}

/** The draft with a change. One that reaches the files dates them again, and the apps are not told of them yet. */
export function editDraft(draft: StartDraft, change: Partial<StartDraft>, now = new Date()): StartDraft {
  const changed = (Object.keys(change) as (keyof StartDraft)[]).filter(field => change[field] !== draft[field]);
  if (changed.length === 0) return draft;
  const next = { ...draft, ...change };
  if (fileText(next) !== fileText(draft)) {
    return { ...next, changedAt: formatRFC822Date(now), told: { release: 'no', artist: 'no' } };
  }
  if (changed.includes('releaseFeedUrl')) next.told = { ...next.told, release: 'no' };
  if (changed.includes('artistFeedUrl')) next.told = { ...next.told, artist: 'no' };
  return next;
}

/** The change of one song, for editDraft(). By GUID: an answer can arrive after the songs changed places. */
export function withSong(draft: StartDraft, guid: string, change: Partial<StartSong> | ((song: StartSong) => Partial<StartSong>)): Partial<StartDraft> {
  const song = draft.songs.find(one => one.guid === guid);
  const part = song && (typeof change === 'function' ? change(song) : change);
  if (!part || Object.keys(part).length === 0) return {};
  return { songs: draft.songs.map(one => (one.guid === guid ? { ...one, ...part } : one)) };
}

const isBlankSong = (song: StartSong): boolean => !(song.title + song.mp3Url + song.coverUrl).trim();

/** The songs that go into the file. An album can have rows that are still empty; they do not count. */
export function releaseSongs(draft: StartDraft): StartSong[] {
  if (draft.kind !== 'album') return draft.songs.slice(0, 1);
  const filled = draft.songs.filter(song => !isBlankSong(song));
  return filled.length > 0 ? filled : draft.songs.slice(0, 1);
}

export const releaseTitle = (draft: StartDraft): string => (draft.kind === 'album' ? draft.albumTitle : draft.songs[0].title).trim();
/** What the pages call the release. */
export const releaseWord = (draft: Pick<StartDraft, 'kind'>): 'song' | 'album' => (draft.kind === 'album' ? 'album' : 'song');

export interface StepProblem {
  /** A field of the draft, `song-<guid>-<field>`, or `sharer-<id>-<name | address | percent>`. */
  field: string;
  message: string;
}

const isBlankSharer = (sharer: Sharer): boolean => !(sharer.name + sharer.address + sharer.percent).trim();
const givenSharers = (sharers: Sharer[]): Sharer[] => sharers.filter(sharer => !isBlankSharer(sharer));
/** The song's own list, which only an album can have. */
const ownSharers = (draft: StartDraft, song: StartSong): Sharer[] | null => (draft.kind === 'album' ? song.sharers : null);
/** "20" or "20 %" as a number, else NaN. */
const percentOf = (sharer: Sharer): number => Number(/^\s*(\d+)\s*%?\s*$/.exec(sharer.percent)?.[1] ?? NaN);
/** Without the invisible characters that a copy from a web page can bring: a wallet does not know that address. */
const addressKey = (address: string): string => address.replace(/\p{Cf}/gu, '').trim().toLowerCase();
/** The artist's address as the feed gets it. Empty means no payments: every page and the feed ask here, so that they agree. */
export const ownAddress = (draft: Pick<StartDraft, 'lightningAddress'>): string => addressKey(draft.lightningAddress);
/** A copied "lightning:" link is not the address itself. */
const isPayAddress = (address: string): boolean => isLightningAddress(address) && !address.includes(':');

/** The people who get a share, as the feed names them. */
export const startShares = (sharers: Sharer[]): { name: string; address: string; percent: number }[] =>
  givenSharers(sharers).map(sharer => ({ name: sharer.name.trim(), address: addressKey(sharer.address), percent: percentOf(sharer) || 0 }));

/** The length of the song in seconds, or null when the text is no length. Only 3:25 or 1:03:25: "3.25" could mean anything. */
export function songSeconds(duration: string): number | null {
  const length = duration.trim();
  return /^(?:\d{1,2}:)?\d{1,3}:[0-5]\d$/.test(length) ? hhmmssToSeconds(length) : null;
}

/** The percent of each payment that the artist gets: what the others leave. */
export function artistShare(sharers: Sharer[]): number {
  return givenSharers(sharers).reduce((left, sharer) => left - (percentOf(sharer) || 0), SPLIT_TOTAL - SUPPORT_SHARE);
}

/** What stops a web address from working in a feed, or null. */
function addressProblem(value: string): string | null {
  const url = normalizeFeedUrl(value);
  if (/\s/.test(url)) return 'This address has a space in it. Rename the file without spaces, upload it again and use the new address.';
  if (!/^https?:\/\//i.test(url)) return 'This is not a web address. It must start with https://';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'This address is not complete.';
  }
  return parsed.username || parsed.password ? 'This address has a user name or a password in it. The files are public, so use an address without them.' : null;
}

/** An address that a browser can open: worth a preview. */
export const isWebAddress = (value: string): boolean => !!normalizeFeedUrl(value) && !addressProblem(value);

/** The same for the address of a feed file or its folder, which Podcast Index takes with fewer characters. */
function feedAddressProblem(value: string): string | null {
  return addressProblem(value)
    ?? (getFeedUrlError(value) ? 'This address has an apostrophe or a special letter in it. Podcast Index cannot use it well. Use only a to z, 0 to 9 and hyphens in the name.' : null);
}

function folderProblem(value: string): string | null {
  const problem = feedAddressProblem(value);
  if (problem) return problem;
  const { pathname } = new URL(normalizeFeedUrl(value));
  // In the text, because a bare ? or # at the end is no search and no hash.
  if (/[?#]/.test(value)) return 'This is the address of a page, not of a folder. It must not have a ? or a # in it.';
  if (/\.(?:xml|rss|html?|php|mp3|jpe?g|png)$/i.test(pathname)) return 'This is the address of a file. Take the file name off, so that the address ends with the folder.';
  return null;
}

/** What is wrong with one list of people who share a payment. `own` is the address of the artist. */
function sharerProblems(sharers: Sharer[], own: string): StepProblem[] {
  const problems: StepProblem[] = [];
  const seen = new Set<string>();
  let shared = 0;
  for (const sharer of sharers) {
    const add = (name: string, message: string) => problems.push({ field: `sharer-${sharer.id}-${name}`, message });
    const address = addressKey(sharer.address);
    if (!sharer.name.trim()) add('name', 'Type a name.');
    if (!isPayAddress(address)) add('address', 'Type the Lightning address of this person. It looks like an email address.');
    else if (address === own) add('address', 'This is your own address. You get the rest without a line here.');
    else if (COMMUNITY_SUPPORT_RECIPIENTS.some(support => support.address === address)) add('address', 'This address gets its 1% already.');
    else if (seen.has(address)) add('address', 'This address is in the list already. Use one line for each person.');
    seen.add(address);
    const percent = percentOf(sharer);
    if (!Number.isInteger(percent) || percent < 1) {
      add('percent', 'Type a whole number, 1 or more.');
    } else {
      shared += percent;
      if (shared > MOST_SHARED) add('percent', `The people here can get ${MOST_SHARED}% together at most, so that you get a part too.`);
    }
  }
  return problems;
}

/** What is still missing or wrong on a page, in the order of its fields. */
export function stepProblems(draft: StartDraft, step: StartStep): StepProblem[] {
  const problems: StepProblem[] = [];
  const add = (field: string, message: string | null) => { if (message) problems.push({ field, message }); };
  const need = (field: keyof StartDraft, message: string, check?: (value: string) => string | null) => {
    const value = text(draft[field]).trim();
    add(field, value ? check?.(value) ?? null : message);
  };
  const optional = (field: keyof StartDraft, check: (value: string) => string | null) => {
    const value = text(draft[field]).trim();
    if (value) add(field, check(value));
  };

  switch (step) {
    case 'need':
      break;
    case 'you':
      need('artistName', 'Type your artist name.');
      optional('photoUrl', addressProblem);
      optional('website', addressProblem);
      break;
    case 'music': {
      if (!draft.kind) {
        add('kind', 'Choose a song or an album.');
        break;
      }
      const album = draft.kind === 'album';
      const release = () => {
        need('coverUrl', 'Paste the address of your cover.', addressProblem);
        need('releaseText', `Write a sentence or two about the ${releaseWord(draft)}. Music apps show it.`);
      };
      if (album) {
        need('albumTitle', 'Type the title of the album.');
        release();
      }
      const used = new Map<string, string>();
      for (const song of releaseSongs(draft)) {
        const field = (name: keyof StartSong) => `song-${song.guid}-${name}`;
        const mp3 = normalizeFeedUrl(song.mp3Url);
        const problem = mp3 ? addressProblem(mp3) : 'Paste the address of the MP3.';
        const other = used.get(mp3);
        if (!song.title.trim()) add(field('title'), 'Type the title of the song.');
        add(field('mp3Url'), problem ?? (other === undefined ? null : `This is the MP3 of ${other || 'another song'} already. Each song has its own MP3.`));
        // Asked only for a file: without one there is nothing to measure yet.
        if (!problem && songSeconds(song.duration) === null) add(field('duration'), 'Type how long the song is, for example 3:25.');
        if (album && song.coverUrl.trim()) add(field('coverUrl'), addressProblem(song.coverUrl));
        if (mp3 && other === undefined) used.set(mp3, song.title.trim());
      }
      if (!album) release();
      break;
    }
    case 'support': {
      optional('supportUrl', addressProblem);
      const lists = [draft.sharers, ...releaseSongs(draft).map(song => ownSharers(draft, song) ?? [])].map(givenSharers);
      const own = ownAddress(draft);
      if (own && !isPayAddress(own)) add('lightningAddress', 'This is not a Lightning address. It looks like an email address: name@wallet.com');
      if (!own && lists.some(list => list.length > 0)) add('lightningAddress', 'Type your own Lightning address too, or take out the people below. A share needs a payment to share.');
      for (const list of lists) problems.push(...sharerProblems(list, own));
      break;
    }
    case 'check':
      if (!draft.place) add('place', 'Choose one of the two answers.');
      if (draft.place === 'folder') need('folderUrl', 'Paste the address of the folder.', folderProblem);
      break;
    case 'online':
      if (draft.place !== 'later') break;
      need('releaseFeedUrl', `Paste the address of the ${releaseWord(draft)} file.`, feedAddressProblem);
      need('artistFeedUrl', 'Paste the address of the artist page file.', feedAddressProblem);
      if (draft.releaseFeedUrl.trim() && normalizeFeedUrl(draft.releaseFeedUrl) === normalizeFeedUrl(draft.artistFeedUrl)) {
        add('artistFeedUrl', `This is the address of the ${releaseWord(draft)} file. The artist page has its own address.`);
      }
      break;
  }
  return problems;
}

/** The first page that still needs something, else the last page: nobody can go past it. */
export function furthestStep(draft: StartDraft): StartStep {
  return START_STEPS.find(step => stepProblems(draft, step).length > 0) ?? 'online';
}

/** The names of the two files, which are also their names on the server. */
export function startFileNames(draft: StartDraft): { release: string; artist: string } {
  if (draft.releaseFile) return { release: draft.releaseFile, artist: ARTIST_FILE_NAME };
  const release = feedFileName(releaseTitle(draft));
  return { release: release === ARTIST_FILE_NAME ? release.replace(/\.xml$/, '-music.xml') : release, artist: ARTIST_FILE_NAME };
}

/** What a download settles: the name of the song or album file, and the guess of each size that nobody has read yet. */
export function takenFiles(draft: StartDraft): Pick<StartDraft, 'releaseFile' | 'songs'> {
  return { releaseFile: startFileNames(draft).release, songs: draft.songs.map(song => (song.fileSize ? song : { ...song, fileSize: UNREAD_SIZE })) };
}

/** Where the two files are, or will be, online. Empty when the artist has not said. */
export function startFeedUrls(draft: StartDraft): { release: string; artist: string } {
  if (draft.place === 'later') return { release: normalizeFeedUrl(draft.releaseFeedUrl), artist: normalizeFeedUrl(draft.artistFeedUrl) };
  const folder = normalizeFeedUrl(draft.folderUrl).replace(/\/+$/, '');
  if (draft.place !== 'folder' || !folder) return { release: '', artist: '' };
  const names = startFileNames(draft);
  return { release: `${folder}/${names.release}`, artist: `${folder}/${names.artist}` };
}

const payee = (name: string, address: string, split: number): ValueRecipient =>
  ({ name: name.trim(), address: addressKey(address), split, type: 'lnaddress' });

export interface StartFeeds {
  album: Album;
  publisher: PublisherFeed;
  releaseXml: string;
  artistXml: string;
}

/** The song or album feed and the publisher feed ("artist page") of a draft. The same draft gives the same files. */
export function buildStartFeeds(draft: StartDraft): StartFeeds {
  const names = startFileNames(draft);
  // Only addresses that were known before the download can be in the files.
  const urls = draft.place === 'folder' ? startFeedUrls(draft) : { release: '', artist: '' };
  const author = draft.artistName.trim();
  const title = releaseTitle(draft);
  const cover = normalizeFeedUrl(draft.coverUrl);
  const songs = releaseSongs(draft);
  /** The artist gets what the others leave. No address, no payments. */
  const recipients = (sharers: Sharer[], address: string): ValueRecipient[] => (address
    ? [
      payee(author, address, artistShare(sharers)),
      ...givenSharers(sharers).map(sharer => payee(sharer.name, sharer.address, percentOf(sharer))),
      ...createSupportRecipients()
    ]
    : []);

  const value = (from: Album['value'], sharers: Sharer[], address: string): Album['value'] => ({ ...from, recipients: recipients(sharers, address) });
  const releaseAddress = ownAddress({ lightningAddress: draft.ownLightningAddress ?? draft.lightningAddress });
  const funding = (typed: string): Album['funding'] => { const url = normalizeFeedUrl(typed); return url ? [{ url, text: `Support ${author}` }] : []; };

  const shared = {
    author,
    // RSS wants a page to link to. The domain of the storage has none, so it is the release in the Podcast Index (Chad,
    // 2026-12-28). That page also opens by GUID; its number exists only after the feed is in the index.
    link: normalizeFeedUrl(draft.website) || `https://podcastindex.org/podcast/${draft.releaseFeedGuid}`,
    language: draft.language,
    explicit: songs.some(song => song.explicit),
    pubDate: draft.publishedAt,
    lastBuildDate: draft.changedAt
  };

  const emptyAlbum = createEmptyAlbum();
  const album: Album = {
    ...emptyAlbum,
    ...shared,
    title,
    description: draft.releaseText.trim(),
    podcastGuid: draft.releaseFeedGuid,
    imageUrl: cover,
    funding: funding(draft.ownSupportUrl ?? draft.supportUrl),
    value: value(emptyAlbum.value, draft.sharers, releaseAddress),
    tracks: songs.map((song, i) => {
      const mp3 = normalizeFeedUrl(song.mp3Url);
      const seconds = songSeconds(song.duration) ?? 0;
      const measured = /^\d+$/.test(song.fileSize);
      const own = releaseAddress ? ownSharers(draft, song) : null;
      return {
        ...createEmptyTrack(i + 1),
        title: song.title.trim(),
        // The text is about the release: on an album it says nothing about one song.
        description: draft.kind === 'album' ? '' : draft.releaseText.trim(),
        guid: song.guid,
        pubDate: draft.publishedAt,
        enclosureUrl: mp3,
        enclosureType: getAudioMimeType(mp3),
        enclosureLength: measured ? song.fileSize : String(seconds * ESTIMATED_BYTES_PER_SECOND),
        enclosureLengthGuess: !measured,
        duration: secondsToHHMMSS(seconds),
        explicit: song.explicit,
        trackArtUrl: draft.kind === 'album' ? normalizeFeedUrl(song.coverUrl) : '',
        ...(own ? { overrideValue: true, value: value(emptyAlbum.value, own, releaseAddress) } : {})
      };
    }),
    sourceFileName: names.release
  };
  Object.assign(album, linkPublisher(album, { feedGuid: draft.artistFeedGuid, feedUrl: urls.artist }));

  const emptyPublisher = createEmptyPublisherFeed();
  const publisher: PublisherFeed = {
    ...emptyPublisher,
    ...shared,
    title: author,
    description: draft.artistText.trim() || `Music by ${author}`,
    podcastGuid: draft.artistFeedGuid,
    imageUrl: normalizeFeedUrl(draft.photoUrl) || cover,
    funding: funding(draft.supportUrl),
    value: value(emptyPublisher.value, [], ownAddress(draft)),
    remoteItems: [{ ...createEmptyRemoteItem(), feedGuid: draft.releaseFeedGuid, feedUrl: urls.release, title, image: cover }],
    sourceFileName: names.artist,
    ...(urls.artist ? { sourceUrl: urls.artist } : {})
  };

  return { album, publisher, releaseXml: generateRssFeed(album), artistXml: generatePublisherRssFeed(publisher) };
}

/** The editor's "Should fix" rules that a complete draft can still meet, in the words of these pages. */
const NOTES: Partial<Record<IssueCode, string>> = {
  'track-size-guess': 'MSP could not read the size of an MP3, so its size in the file is a guess. Apps can show the wrong download size.',
  'url-http': 'One of your addresses starts with http://. Some apps refuse it. Use https:// if your website has it.'
};

/** What the artist should know before the download, but does not have to fix. */
export function startNotes(draft: StartDraft): string[] {
  const { album, publisher } = buildStartFeeds(draft);
  const codes = new Set([
    ...getShouldFixIssues({ feedType: 'album', album, publisherFeed: null }),
    ...getShouldFixIssues({ feedType: 'publisher', album, publisherFeed: publisher })
  ].map(issue => issue.code));
  return [...codes].flatMap(code => NOTES[code] ?? []);
}
