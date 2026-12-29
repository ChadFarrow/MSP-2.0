// "Add your songs" (/add): everything of one artist. The browser holds it while the artist works, and
// two folders keep it: MUSIC_FOLDER with the songs, the art and the feeds, and MSP_FOLDER, from which MSP opens it again.
import { toFileNamePart } from './downloadName';
import { isFreeAddress } from './cloudStorage';
import { formatRFC822Date } from './dateUtils';
import { ARTIST_FIELDS, emptyRelease, missingFields, MUSIC_FOLDER, musicFolderUrl, releaseFolder, siteProblem, takeDraft, type DropRelease } from './dropRelease';
import { buildStartFeeds, createStartDraft, readStartDraft, releaseTitle, startFeedUrls, type StartDraft, type Told } from './startFeeds';
import { generatePublisherRssFeed } from './xmlGenerator';

/** One release: what the artist works on, and its draft of the last download (or a new one). */
export interface Entry {
  base: StartDraft;
  r: DropRelease;
}

/** What a download holds. The date and the answer are those of the artist page, which lists every release. */
export interface Catalog {
  version: 1;
  changedAt: string;
  told: Told;
  /** The artist's storage at Cloudflare, when the music lives there. MSP then sends the files itself. */
  cloud?: string;
  /** The feeds that the apps know at the free address of the storage. It leads to the domain of the artist, once there is one. */
  was?: string[];
  /** By the path in MUSIC_FOLDER: the SHA-256 of each feed that MSP alone wrote, or '' for one that also holds what the artist added somewhere else (dropMerge.ts). */
  wrote?: Record<string, string>;
  /** The newest first. */
  releases: StartDraft[];
}

export interface Music {
  entries: Entry[];
  /** The last download. */
  last: Catalog | null;
  /** Where the music will live, while there is no song yet. Later each release has it. */
  site?: string;
  /** The storage that the artist connected last. It counts only while `site` is the same place. */
  cloud?: string;
}

export const NO_MUSIC: Music = { entries: [], last: null };

/**
 * What only MSP needs stands beside MUSIC_FOLDER, never in it: an artist who moves to another place takes that one
 * folder, with nothing to clean out (Chad, 2026-12-28). It has nothing that the feeds do not say.
 */
export const MSP_FOLDER = 'msp';
export const CATALOG_FILE = 'msp-catalog.json';
const FREE_FEED = /^https:\/\/msp-music\.[a-z0-9-]+\.workers\.dev\/music\/(?:\w[\w.-]*\/)?\w[\w.-]*\.xml$/;

const artistPart = (r: Partial<DropRelease>): Partial<DropRelease> => Object.fromEntries(ARTIST_FIELDS.filter(field => field in r).map(field => [field, r[field]]));

/** A new release of the same artist: the same artist page, and the answers that are about the artist. */
export function newEntry({ entries, last, site = '' }: Music, language: string): Entry {
  const known = entries[0]?.base ?? last?.releases[0];
  const base = createStartDraft(language);
  if (known) Object.assign(base, { artistFeedGuid: known.artistFeedGuid, language: known.language });
  return { base, r: { ...emptyRelease(base), site, ...(entries[0] && artistPart(entries[0].r)) } };
}

/** Change one release. What is about the artist changes in every release. */
export function changeRelease(entries: Entry[], guid: string, change: Partial<DropRelease>): Entry[] {
  const shared = artistPart(change);
  const all = Object.keys(shared).length > 0;
  return entries.map(entry => (entry.base.releaseFeedGuid === guid ? { ...entry, r: { ...entry.r, ...change } } : all ? { ...entry, r: { ...entry.r, ...shared } } : entry));
}

/** The artist page of all releases. startFeeds.ts writes it for one release; the others go in its list. */
export function artistPageXml(releases: StartDraft[], changedAt: string): string {
  const pages = releases.map(draft => buildStartFeeds(draft).publisher);
  const first = releases.reduce((a, b) => (Date.parse(b.publishedAt) < Date.parse(a.publishedAt) ? b : a));
  return generatePublisherRssFeed({
    ...pages[0],
    explicit: pages.some(page => page.explicit),
    pubDate: first.publishedAt,
    lastBuildDate: changedAt,
    remoteItems: pages.flatMap(page => page.remoteItems)
  });
}

const FEED_PATH = /^(?:\w[\w.-]*\/)?\w[\w.-]*\.xml$/;

/** Everything as a download fixes it. Only what changed gets a new date, and the apps are not told of that yet. `used`: names that the storage has for something else (dropMerge.ts). */
export function takeCatalog({ entries, last, cloud }: Music, now = new Date(), used: ReadonlySet<string> = new Set()): Catalog {
  // Also those of a release that went out: the apps can still know its address.
  const names = new Set([...entries.map(({ base }) => base.releaseFile), ...(last?.releases ?? []).map(({ releaseFile }) => releaseFile), ...used]);
  const releases = entries.map(({ r, base }) => {
    const draft = takeDraft(r, base, now, names);
    names.add(draft.releaseFile);
    return draft;
  });
  const same = last !== null && artistPageXml(releases, last.changedAt) === artistPageXml(last.releases, last.changedAt);
  const here = !!cloud && musicFolderUrl(cloud) === releases[0]?.folderUrl;
  return { version: 1, ...(here ? { cloud } : {}), ...(last?.was ? { was: last.was } : {}), ...(last?.wrote ? { wrote: last.wrote } : {}), releases, changedAt: same ? last.changedAt : formatRFC822Date(now), told: same ? last.told : 'no' };
}

/** Without the dates and the answers of the apps: two downloads with the same files are equal here. */
const content = ({ releases }: Catalog): string => JSON.stringify(releases.map(draft => ({ ...draft, changedAt: '', told: '' })));
export const sameContent = (a: Catalog | null, b: Catalog | null): boolean => !!a && !!b && content(a) === content(b);

/** Did something about the artist change since the last download? */
export const artistChanged = (now: Catalog, last: Catalog | null): boolean => !!last
  && (['artistName', 'artistText', 'photoUrl', 'website', 'supportUrl', 'lightningAddress'] as const).some(field => now.releases[0][field] !== last.releases[0][field]);

/** The music after a download, or after the apps were told. */
export function settle(music: Music, catalog: Catalog): Music {
  const drafts = new Map(catalog.releases.map(draft => [draft.releaseFeedGuid, draft]));
  return { ...music, last: catalog, entries: music.entries.map(entry => ({ ...entry, base: drafts.get(entry.base.releaseFeedGuid) ?? entry.base })) };
}

/** Is all of it in the storage, as it is on the page? A song that still has its file here can come from a ZIP that was never sent. */
export const isSaved = (music: Music): boolean => music.entries.length > 0
  && music.entries.every(({ r }) => missingFields(r).length === 0 && r.songs.every(({ file }) => !(file instanceof Blob)))
  && sameContent(takeCatalog(music), music.last);

/** The songs that the storage has need no place in this browser (Chad, 2026-12-28). They play from there. */
export function letGo(music: Music, { releases }: Catalog): Music {
  const there = new Map(releases.flatMap(({ songs }) => songs).map(({ guid, mp3Url, fileSize }) => [guid, { name: mp3Url.split('/').pop()!, size: Number(fileSize), at: mp3Url }]));
  return {
    ...music,
    entries: music.entries.map(({ base, r }) => ({
      base, r: { ...r, songs: r.songs.map(song => { const file = there.get(song.id); return file?.size === song.file.size ? { ...song, file, url: file.at } : song; }) }
    }))
  };
}

export const artistPageUrl = (catalog: Catalog): string => startFeedUrls(catalog.releases[0]).artist;

/** The answers of the apps, by the address of the feed. */
export function withTold(catalog: Catalog, told: Record<string, Told>): Catalog {
  const was = [...new Set([...(catalog.was ?? []), ...Object.keys(told).filter(isFreeAddress)])];
  return {
    ...catalog,
    ...(was.length > 0 ? { was } : {}),
    told: told[artistPageUrl(catalog)] ?? catalog.told,
    releases: catalog.releases.map(draft => ({ ...draft, told: { ...draft.told, release: told[startFeedUrls(draft).release] ?? draft.told.release } }))
  };
}

/** The same feed at the free address, when the apps know it there. The path is the same: it is the same bucket. */
export const freeUrlOf = (url: string, { was = [] }: Catalog): string | undefined =>
  isFreeAddress(url) ? undefined : was.find(old => new URL(old).pathname === new URL(url).pathname);

/**
 * The titles of what the storage lists and this page does not know. MSP writes the whole artist page each time, so an
 * upload from here would take these releases off it: another computer, or a browser that forgot the music.
 */
export const notHere = (there: Catalog | null, { entries, last }: Music): string[] => {
  const known = new Set([...entries.map(({ base }) => base), ...(last?.releases ?? [])].map(({ releaseFeedGuid }) => releaseFeedGuid));
  return (there?.releases ?? []).filter(({ releaseFeedGuid }) => !known.has(releaseFeedGuid)).map(releaseTitle);
};

/** Dated, so that the artist finds the newest one. */
export const zipName = (catalog: Catalog, now = new Date()): string =>
  `${toFileNamePart(catalog.releases[0].artistName, { fallback: 'my' })}-music-${now.toISOString().slice(0, 10)}.zip`;

/**
 * CATALOG_FILE, or null when it is none. The file comes from outside, so its names must be plain
 * names: they become paths in the next ZIP, and each address must be inside the one folder.
 */
export function readCatalog(stored: unknown): Catalog | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { version, changedAt, told, cloud, was, wrote, releases } = stored as Record<string, unknown>;
  if (version !== 1 || typeof changedAt !== 'string' || !Number.isFinite(Date.parse(changedAt)) || !Array.isArray(releases)) return null;
  const drafts = releases.map(readStartDraft);
  if (drafts.length === 0 || !drafts.every(draft => draft !== null)) return null;
  const { artistFeedGuid, folderUrl } = drafts[0];
  if (folderUrl && (!folderUrl.endsWith(`/${MUSIC_FOLDER}`) || siteProblem(folderUrl, drafts[0]))) return null;
  const inside = (url: string) => url.startsWith(`${folderUrl}/`) && /^\w[\w.-]*\/\w[\w.-]*$/.test(url.slice(folderUrl.length + 1));
  const photo = drafts[0].photoUrl;
  if (photo && !(photo.startsWith(`${folderUrl}/`) && /^\w[\w.-]*$/.test(photo.slice(folderUrl.length + 1)))) return null;
  const good = drafts.every(draft => FEED_PATH.test(draft.releaseFile) && draft.artistFeedGuid === artistFeedGuid && draft.folderUrl === folderUrl && draft.photoUrl === photo
    && [draft.coverUrl, ...draft.songs.map(song => song.mp3Url)].every(inside));
  const unique = (values: string[]) => new Set(values).size === values.length;
  if (!good || !unique(drafts.map(draft => releaseFolder(draft.releaseFile))) || !unique(drafts.map(draft => draft.releaseFeedGuid))) return null;
  const here = typeof cloud === 'string' && cloud !== '' && musicFolderUrl(cloud) === folderUrl;
  const old = (Array.isArray(was) ? was : []).filter((url): url is string => typeof url === 'string' && FREE_FEED.test(url));
  const sums = Object.entries(typeof wrote === 'object' && wrote !== null ? wrote : {}).filter(([path, sum]) => FEED_PATH.test(path) && typeof sum === 'string');
  return { version: 1, ...(here ? { cloud } : {}), ...(old.length > 0 ? { was: old } : {}), ...(sums.length > 0 ? { wrote: Object.fromEntries(sums) as Record<string, string> } : {}), changedAt, told: told === 'yes' || told === 'unsure' ? told : 'no', releases: drafts };
}
