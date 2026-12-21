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

export const START_STEPS = ['need', 'you', 'song', 'support', 'check', 'online'] as const;
export type StartStep = (typeof START_STEPS)[number];

/** Somebody who gets a part of each Lightning payment for the song. */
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

export interface StartDraft {
  version: 1;
  step: StartStep;
  // Made once, when the draft starts: a second download is never a second song.
  songFeedGuid: string;
  artistFeedGuid: string;
  trackGuid: string;
  publishedAt: string;
  /** The last change of an answer that is in the files: their lastBuildDate, which tells an old upload from the new one. */
  changedAt: string;
  artistName: string;
  artistText: string;
  photoUrl: string;
  website: string;
  songTitle: string;
  mp3Url: string;
  coverUrl: string;
  songText: string;
  duration: string;
  /** In bytes, or UNREAD_SIZE. Without a number the feed gets an estimate, marked as a guess. */
  fileSize: string;
  /** The name that the song file was downloaded with. It stays, or a corrected title would put a second copy online. */
  songFile: string;
  explicit: boolean;
  language: string;
  supportUrl: string;
  lightningAddress: string;
  sharers: Sharer[];
  /** Does the artist know the folder of the two files, or get an address after the upload? */
  place: '' | 'folder' | 'later';
  folderUrl: string;
  /** Typed on the last page when `place` is 'later'. Never in the files: they are online by then. */
  songFeedUrl: string;
  artistFeedUrl: string;
  told: { song: Told; artist: Told };
}

const TEXT_FIELDS = [
  'artistName', 'artistText', 'photoUrl', 'website', 'songTitle', 'mp3Url', 'coverUrl', 'songText', 'duration',
  'fileSize', 'songFile', 'supportUrl', 'lightningAddress', 'folderUrl', 'songFeedUrl', 'artistFeedUrl'
] as const satisfies readonly (keyof StartDraft)[];

const SPLIT_TOTAL = 100;
const SUPPORT_SHARE = createSupportRecipients().reduce((sum, recipient) => sum + recipient.split, 0);
/** What the artist can give to other people: they always keep 1% themselves. */
const MOST_SHARED = SPLIT_TOTAL - SUPPORT_SHARE - 1;

const ARTIST_FILE_NAME = 'artist-page.xml';

/** The editor's language for a browser language such as "de-AT", else English. */
function feedLanguage(browserLanguage: string | undefined): string {
  const code = browserLanguage?.toLowerCase().split('-')[0];
  return LANGUAGES.some(({ value }) => value === code) ? code! : 'en';
}

export function createStartDraft(browserLanguage?: string, now = new Date()): StartDraft {
  const date = formatRFC822Date(now);
  return {
    version: 1,
    step: 'need',
    songFeedGuid: crypto.randomUUID(),
    artistFeedGuid: crypto.randomUUID(),
    trackGuid: crypto.randomUUID(),
    publishedAt: date,
    changedAt: date,
    artistName: '', artistText: '', photoUrl: '', website: '',
    songTitle: '', mp3Url: '', coverUrl: '', songText: '', duration: '', fileSize: '', songFile: '',
    explicit: false,
    language: feedLanguage(browserLanguage),
    supportUrl: '', lightningAddress: '',
    sharers: [],
    place: '',
    folderUrl: '', songFeedUrl: '', artistFeedUrl: '',
    told: { song: 'no', artist: 'no' }
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const readTold = (value: unknown): Told => (value === 'yes' || value === 'unsure' ? value : 'no');
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * A draft from storage, or null when it is none. Without its GUIDs and dates it could
 * not make the same files again, so such a draft is no draft; any other damaged field
 * reads as empty, and its page asks for it again.
 */
export function readStartDraft(stored: unknown): StartDraft | null {
  if (!isRecord(stored) || stored.version !== 1) return null;
  const { songFeedGuid, artistFeedGuid, trackGuid, publishedAt, changedAt } = stored;
  if (![songFeedGuid, artistFeedGuid, trackGuid].every(guid => isUuidGuid(text(guid)))) return null;
  if (![publishedAt, changedAt].every(date => Number.isFinite(Date.parse(text(date))))) return null;
  const told = isRecord(stored.told) ? stored.told : {};
  const draft: StartDraft = {
    ...createStartDraft(text(stored.language)),
    songFeedGuid: text(songFeedGuid),
    artistFeedGuid: text(artistFeedGuid),
    trackGuid: text(trackGuid),
    publishedAt: text(publishedAt),
    changedAt: text(changedAt),
    step: START_STEPS.find(step => step === stored.step) ?? 'need',
    explicit: stored.explicit === true,
    place: stored.place === 'folder' || stored.place === 'later' ? stored.place : '',
    sharers: (Array.isArray(stored.sharers) ? stored.sharers : []).filter(isRecord).flatMap(({ id, name, address, percent }) =>
      [id, name, address, percent].every(value => typeof value === 'string') && id
        ? [{ id: text(id), name: text(name), address: text(address), percent: text(percent) }]
        : []),
    told: { song: readTold(told.song), artist: readTold(told.artist) }
  };
  for (const field of TEXT_FIELDS) draft[field] = text(stored[field]);
  return draft;
}

/** Answers that are not in the two files. */
const NOT_IN_FILES: readonly string[] = ['step', 'songFile', 'songFeedUrl', 'artistFeedUrl', 'told'];

/** The draft with a change. One that reaches the files dates them again, and the apps are not told of them yet. */
export function editDraft(draft: StartDraft, change: Partial<StartDraft>, now = new Date()): StartDraft {
  const changed = (Object.keys(change) as (keyof StartDraft)[]).filter(field => change[field] !== draft[field]);
  if (changed.length === 0) return draft;
  const next = { ...draft, ...change };
  // An unread size leaves the guess in the file as it was.
  const inFiles = changed.filter(field => !NOT_IN_FILES.includes(field) && !(field === 'fileSize' && !draft.fileSize && next.fileSize === UNREAD_SIZE));
  if (inFiles.length > 0) {
    return { ...next, changedAt: formatRFC822Date(now), told: { song: 'no', artist: 'no' } };
  }
  if (changed.includes('songFeedUrl')) next.told = { ...next.told, song: 'no' };
  if (changed.includes('artistFeedUrl')) next.told = { ...next.told, artist: 'no' };
  return next;
}

export interface StepProblem {
  /** A field of the draft, or `sharer-<id>-<name | address | percent>`. */
  field: string;
  message: string;
}

const isBlankSharer = (sharer: Sharer): boolean => !(sharer.name + sharer.address + sharer.percent).trim();
const givenSharers = (draft: StartDraft): Sharer[] => draft.sharers.filter(sharer => !isBlankSharer(sharer));
/** "20" or "20 %" as a number, else NaN. */
const percentOf = (sharer: Sharer): number => Number(/^\s*(\d+)\s*%?\s*$/.exec(sharer.percent)?.[1] ?? NaN);
const addressKey = (address: string): string => address.trim().toLowerCase();
/** A copied "lightning:" link is not the address itself. */
const isPayAddress = (address: string): boolean => isLightningAddress(address) && !address.includes(':');

/** The people who get a share, as the feed names them. */
export const startShares = (draft: StartDraft): { name: string; percent: number }[] =>
  givenSharers(draft).map(sharer => ({ name: sharer.name.trim(), percent: percentOf(sharer) || 0 }));

/** The length of the song in seconds, or null when the text is no length. Only 3:25 or 1:03:25: "3.25" could mean anything. */
export function songSeconds(duration: string): number | null {
  const length = duration.trim();
  return /^(?:\d{1,2}:)?\d{1,3}:[0-5]\d$/.test(length) ? hhmmssToSeconds(length) : null;
}

/** The percent of each payment that the artist gets: what the others leave. */
export function artistShare(draft: StartDraft): number {
  return givenSharers(draft).reduce((left, sharer) => left - (percentOf(sharer) || 0), SPLIT_TOTAL - SUPPORT_SHARE);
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
  const { search, hash, pathname } = new URL(normalizeFeedUrl(value));
  if (search || hash) return 'This is the address of a page, not of a folder. It must not have a ? or a # in it.';
  if (/\.(?:xml|rss|html?|php|mp3|jpe?g|png)$/i.test(pathname)) return 'This is the address of a file. Take the file name off, so that the address ends with the folder.';
  return null;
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
    case 'song':
      need('songTitle', 'Type the title of the song.');
      need('mp3Url', 'Paste the address of your MP3.', addressProblem);
      // Asked only for a file: without one there is nothing to measure yet.
      if (normalizeFeedUrl(draft.mp3Url) && !addressProblem(draft.mp3Url) && songSeconds(draft.duration) === null) {
        add('duration', 'Type how long the song is, for example 3:25.');
      }
      need('coverUrl', 'Paste the address of your cover.', addressProblem);
      need('songText', 'Write a sentence or two about the song. Music apps show it.');
      break;
    case 'support': {
      optional('supportUrl', addressProblem);
      const sharers = givenSharers(draft);
      const own = addressKey(draft.lightningAddress);
      if (own && !isPayAddress(own)) add('lightningAddress', 'This is not a Lightning address. It looks like an email address: name@wallet.com');
      if (!own && sharers.length > 0) add('lightningAddress', 'Type your own Lightning address too, or take out the people below. A share needs a payment to share.');
      const seen = new Set<string>();
      let shared = 0;
      for (const sharer of sharers) {
        const field = (name: string) => `sharer-${sharer.id}-${name}`;
        const address = addressKey(sharer.address);
        if (!sharer.name.trim()) add(field('name'), 'Type a name.');
        if (!isPayAddress(address)) add(field('address'), 'Type the Lightning address of this person. It looks like an email address.');
        else if (address === own) add(field('address'), 'This is your own address. You get the rest without a line here.');
        else if (COMMUNITY_SUPPORT_RECIPIENTS.some(support => support.address === address)) add(field('address'), 'This address gets its 1% already.');
        else if (seen.has(address)) add(field('address'), 'This address is in the list already. Use one line for each person.');
        seen.add(address);
        const percent = percentOf(sharer);
        if (!Number.isInteger(percent) || percent < 1) {
          add(field('percent'), 'Type a whole number, 1 or more.');
        } else {
          shared += percent;
          if (shared > MOST_SHARED) add(field('percent'), `The people here can get ${MOST_SHARED}% together at most, so that you get a part too.`);
        }
      }
      break;
    }
    case 'check':
      if (!draft.place) add('place', 'Choose one of the two answers.');
      if (draft.place === 'folder') need('folderUrl', 'Paste the address of the folder.', folderProblem);
      break;
    case 'online':
      if (draft.place !== 'later') break;
      need('songFeedUrl', 'Paste the address of the song file.', feedAddressProblem);
      need('artistFeedUrl', 'Paste the address of the artist page file.', feedAddressProblem);
      if (draft.songFeedUrl.trim() && normalizeFeedUrl(draft.songFeedUrl) === normalizeFeedUrl(draft.artistFeedUrl)) {
        add('artistFeedUrl', 'This is the address of the song file. The artist page has its own address.');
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
export function startFileNames(draft: StartDraft): { song: string; artist: string } {
  if (draft.songFile) return { song: draft.songFile, artist: ARTIST_FILE_NAME };
  const song = feedFileName(draft.songTitle);
  return { song: song === ARTIST_FILE_NAME ? song.replace(/\.xml$/, '-song.xml') : song, artist: ARTIST_FILE_NAME };
}

/** What a download settles: the name of the song file, and the guess of a size that nobody has read yet. */
export function takenFiles(draft: StartDraft): Pick<StartDraft, 'songFile' | 'fileSize'> {
  return { songFile: startFileNames(draft).song, fileSize: draft.fileSize || UNREAD_SIZE };
}

/** Where the two files are, or will be, online. Empty when the artist has not said. */
export function startFeedUrls(draft: StartDraft): { song: string; artist: string } {
  if (draft.place === 'later') return { song: normalizeFeedUrl(draft.songFeedUrl), artist: normalizeFeedUrl(draft.artistFeedUrl) };
  const folder = normalizeFeedUrl(draft.folderUrl).replace(/\/+$/, '');
  if (draft.place !== 'folder' || !folder) return { song: '', artist: '' };
  const names = startFileNames(draft);
  return { song: `${folder}/${names.song}`, artist: `${folder}/${names.artist}` };
}

const payee = (name: string, address: string, split: number): ValueRecipient =>
  ({ name: name.trim(), address: addressKey(address), split, type: 'lnaddress' });

export interface StartFeeds {
  album: Album;
  publisher: PublisherFeed;
  songXml: string;
  artistXml: string;
}

/** The song feed and the publisher feed ("artist page") of a draft. The same draft gives the same files. */
export function buildStartFeeds(draft: StartDraft): StartFeeds {
  const names = startFileNames(draft);
  // Only addresses that were known before the download can be in the files.
  const urls = draft.place === 'folder' ? startFeedUrls(draft) : { song: '', artist: '' };
  const author = draft.artistName.trim();
  const title = draft.songTitle.trim();
  const cover = normalizeFeedUrl(draft.coverUrl);
  const mp3 = normalizeFeedUrl(draft.mp3Url);
  const supportUrl = normalizeFeedUrl(draft.supportUrl);
  const seconds = songSeconds(draft.duration) ?? 0;
  const measured = /^\d+$/.test(draft.fileSize);
  const sharers = draft.lightningAddress.trim() ? givenSharers(draft) : [];
  const recipients = (share: number, others: ValueRecipient[]): ValueRecipient[] =>
    draft.lightningAddress.trim() ? [payee(author, draft.lightningAddress, share), ...others, ...createSupportRecipients()] : [];

  const shared = {
    author,
    // RSS wants a page to link to. The support page is one that the artist has.
    link: normalizeFeedUrl(draft.website) || supportUrl,
    language: draft.language,
    explicit: draft.explicit,
    pubDate: draft.publishedAt,
    lastBuildDate: draft.changedAt,
    funding: supportUrl ? [{ url: supportUrl, text: `Support ${author}` }] : []
  };

  const emptyAlbum = createEmptyAlbum();
  const album: Album = {
    ...emptyAlbum,
    ...shared,
    title,
    description: draft.songText.trim(),
    podcastGuid: draft.songFeedGuid,
    imageUrl: cover,
    value: {
      ...emptyAlbum.value,
      recipients: recipients(artistShare(draft), sharers.map(sharer => payee(sharer.name, sharer.address, percentOf(sharer))))
    },
    tracks: [{
      ...createEmptyTrack(1),
      title,
      description: draft.songText.trim(),
      guid: draft.trackGuid,
      pubDate: draft.publishedAt,
      enclosureUrl: mp3,
      enclosureType: getAudioMimeType(mp3),
      enclosureLength: measured ? draft.fileSize : String(seconds * ESTIMATED_BYTES_PER_SECOND),
      enclosureLengthGuess: !measured,
      duration: secondsToHHMMSS(seconds),
      explicit: draft.explicit
    }],
    sourceFileName: names.song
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
    value: { ...emptyPublisher.value, recipients: recipients(SPLIT_TOTAL - SUPPORT_SHARE, []) },
    remoteItems: [{ ...createEmptyRemoteItem(), feedGuid: draft.songFeedGuid, feedUrl: urls.song, title, image: cover }],
    sourceFileName: names.artist,
    ...(urls.artist ? { sourceUrl: urls.artist } : {})
  };

  return { album, publisher, songXml: generateRssFeed(album), artistXml: generatePublisherRssFeed(publisher) };
}

/** The editor's "Should fix" rules that a complete draft can still meet, in the words of these pages. */
const NOTES: Partial<Record<IssueCode, string>> = {
  'channel-link-missing': 'You gave no website and no support link. The files work, but some feed checkers ask for a link.',
  'track-size-guess': 'MSP could not read the size of your MP3, so the size in the file is a guess. Apps can show the wrong download size.',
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
