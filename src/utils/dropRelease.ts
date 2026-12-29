// "Add your songs" (/add): a release made from the files on the artist's computer.
//
// This module only turns what the files say into a StartDraft, the same draft that /start
// has at its last page. startFeeds.ts makes the feeds from it: put no feed rule here.
import { hhmmssToSeconds, secondsToHHMMSS } from './audioUtils';
import { toFileNamePart } from './downloadName';
import { buildStartFeeds, editDraft, releaseTitle, stepProblems, takenFiles, type StartDraft } from './startFeeds';
import { normalizeFeedUrl } from './urlValidation';

/** A song that is in the artist's storage, and not in this browser. It plays from there. */
export interface StoredFile {
  name: string;
  size: number;
  at: string;
}

/** The storage answers, but has not this file. */
export class GoneError extends Error {}

/** The file itself, loaded from the storage when it is only there. */
export async function bytesOf(file: Blob | StoredFile, ask: typeof fetch = fetch): Promise<Blob> {
  if (file instanceof Blob) return file;
  const response = await ask(file.at);
  if (response.status === 404) throw new GoneError(file.name);
  const blob = await response.blob();
  if (!response.ok || blob.size !== file.size) throw new Error('not the whole file');
  return blob;
}

/** The SHA-256 of a file, as the program in the storage notes it. */
export async function sumOf(file: Blob): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface DropSong {
  /** Also the GUID of the song in the feed. */
  id: string;
  title: string;
  /** The title came from the file name, and nobody has looked at it yet. */
  guessed: boolean;
  explicit: boolean;
  seconds: number;
  file: File | StoredFile;
  /** To play the song on the page: an object URL, or its address in the storage. */
  url: string;
}

export interface DropCover {
  /** In its file name, so that another picture gets another address: apps keep a picture by its address. */
  id: string;
  file: Blob;
  url: string;
  width: number;
  height: number;
  /** Found inside a song, not given as a picture. */
  fromSong: boolean;
}

export interface DropRelease {
  artist: string;
  /** Of the artist page (the publisher feed). Without a photo it has the art of the newest release. */
  artistText: string;
  photo: DropCover | null;
  /** Of an album. One song has its own title. */
  title: string;
  about: string;
  cover: DropCover | null;
  songs: DropSong[];
  language: string;
  /** The band's own page, as typed. Not `site`: a storage has no page. */
  website: string;
  /** These two are of the artist page, and each release has them too. */
  supportUrl: string;
  lightning: string;
  /** Of this release alone, once the artist typed something else on its page (Chad, 2026-12-28). '' is none. */
  ownSupportUrl?: string;
  ownLightning?: string;
  /** The artist's website, as typed. The folder MUSIC_FOLDER goes there. */
  site: string;
}

/** What is about the artist, and so the same in every release. */
export const ARTIST_FIELDS = ['artist', 'artistText', 'photo', 'website', 'supportUrl', 'lightning', 'site'] as const satisfies readonly (keyof DropRelease)[];

/** The one folder that the artist uploads, with every release in it. */
export const MUSIC_FOLDER = 'music';

export const emptyRelease = (base: StartDraft): DropRelease =>
  ({ artist: '', artistText: '', photo: null, title: '', about: '', cover: null, songs: [], language: base.language, website: '', supportUrl: '', lightning: '', site: '' });

type Support = Pick<DropRelease, 'supportUrl' | 'lightning'>;
const OWN = { supportUrl: 'ownSupportUrl', lightning: 'ownLightning' } as const satisfies Record<keyof Support, keyof DropRelease>;
const SUPPORT = Object.keys(OWN) as (keyof Support)[];

/** How listeners of this release support the artist. */
export const supportOf = (r: DropRelease): Support => ({ supportUrl: r.ownSupportUrl ?? r.supportUrl, lightning: r.ownLightning ?? r.lightning });
export const hasOwnSupport = (r: DropRelease): boolean => SUPPORT.some(field => r[OWN[field]] !== undefined);

/** Typed on the page of a release. The same as on the artist page is not its own: then it follows that page again. */
export const ownSupport = (r: DropRelease, change: Partial<Support>): Partial<DropRelease> =>
  Object.fromEntries(SUPPORT.filter(field => field in change).map(field => [OWN[field], change[field] === r[field] ? undefined : change[field]]));

/** The page of the first release comes before the artist page. What the artist typed there is for both, when the artist page has nothing yet. */
export const sharedSupport = (r: DropRelease): Partial<DropRelease> =>
  Object.fromEntries(SUPPORT.filter(field => !r[field].trim() && r[OWN[field]]?.trim()).flatMap(field => [[field, r[OWN[field]]], [OWN[field], undefined]]));

export const isAlbum = (r: DropRelease): boolean => r.songs.length > 1;
export const releaseName = (r: DropRelease): string => (isAlbum(r) ? r.title : r.songs[0]?.title ?? '').trim();
export const releaseNoun = (r: DropRelease): 'song' | 'album' => (isAlbum(r) ? 'album' : 'song');

/** What is still missing on the page of the songs, by the id of its field, in the order of the page. */
export function missingFields(r: DropRelease): string[] {
  return [
    ...(isAlbum(r) && !r.title.trim() ? ['title'] : []),
    ...(r.cover ? [] : ['cover']),
    ...(r.songs.length > 0 ? [] : ['songs']),
    ...r.songs.filter(song => !song.title.trim()).map(song => `song-${song.id}`)
  ];
}

const extension = (name: string): string => /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? 'mp3';
const songFile = (song: DropSong, i: number): string =>
  `${String(i + 1).padStart(2, '0')}-${toFileNamePart(song.title, { fallback: `song-${song.id.slice(0, 8)}` })}.${extension(song.file.name)}`;
const pictureFile = (name: string, { id, file }: DropCover): string => `${name}-${id}.${file.type === 'image/png' ? 'png' : 'jpg'}`;
/** The id in the name of a picture, so that an opened copy keeps its address. */
const pictureId = (url: string): string | undefined => /-(\w+)\.\w+$/.exec(url)?.[1];

/** A song that was downloaded before keeps its file name: with a new one it would need a new upload, and its old address would be dead. A new song never gets the name of one that went out. */
function songFiles(r: DropRelease, base: StartDraft, isUsed: (name: string) => boolean): string[] {
  const old = new Map(isTaken(base) ? base.songs.map(song => [song.guid, song.mp3Url.split('/').pop()!]) : []);
  const used = new Set(old.values());
  return r.songs.map((song, i) => {
    const kept = old.get(song.id);
    if (kept) return kept;
    const plain = songFile(song, i);
    let name = plain;
    for (let n = 2; used.has(name) || isUsed(name); n += 1) name = plain.replace(/(\.\w+)$/, `-${n}$1`);
    used.add(name);
    return name;
  });
}

const automaticText = (name: string, artist: string): string => `${name} by ${artist}`;

/** A web address as the feed gets it. "yourband.com" is enough. */
export function webAddress(typed: string): string {
  const url = normalizeFeedUrl(typed);
  return /^[\w-]+(\.[\w-]+)+(?:[/?#]|$)/.test(url) ? `https://${url}` : url;
}

/** The address of the folder that the artist uploads, or '' for no address. "example.com" is enough. */
export function musicFolderUrl(site: string): string {
  const typed = normalizeFeedUrl(site).replace(/\/+$/, '');
  if (!typed) return '';
  const url = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  return url.endsWith(`/${MUSIC_FOLDER}`) ? url : `${url}/${MUSIC_FOLDER}`;
}

/** Places that give an artist a page, but no folder for files. A domain of the artist's own does not show it. */
const NO_FOLDER: [RegExp, string][] = [
  [/(^|\.)(bandcamp\.com|wavlake\.com|soundcloud\.com|spotify\.com|youtube\.com|youtu\.be|distrokid\.com)$/, 'This page plays your music, but it is not a place for your files: you cannot upload a folder there. Use your own website or your own storage.'],
  [/(^|\.)(wixsite\.com|wixstudio\.com|squarespace\.com|instagram\.com|facebook\.com|linktr\.ee|tiktok\.com)$/, 'You cannot upload a folder of files there. Choose “My website is made with Wix, Squarespace or a similar tool” to see what you can do.']
];

/** What is wrong with the address of the website, or null. */
export function siteProblem(site: string, base: StartDraft): string | null {
  const folderUrl = musicFolderUrl(site);
  if (!folderUrl) return 'Type the address of your website.';
  // The address of a page or a file, before the folder is put behind it.
  const typed = stepProblems({ ...base, place: 'folder', folderUrl: folderUrl.slice(0, -MUSIC_FOLDER.length - 1) }, 'check')[0];
  if (typed) return typed.message;
  const { hostname } = new URL(folderUrl);
  if (!hostname.includes('.')) return 'This address is not complete. It looks like this: https://yourwebsite.com';
  return NO_FOLDER.find(([host]) => host.test(hostname))?.[1] ?? null;
}

/**
 * The folder of a release, from the name of its feed: "small-hours/small-hours.xml". Everything of a release is in
 * its folder, so many releases are not a long list of feeds (Chad, 2026-12-28). A release from before that has
 * its feed beside its folder ("small_hours.xml", then also with "_") and KEEPS it there: the apps know the feed at that address.
 */
export const releaseFolder = (releaseFile: string): string => releaseFile.replace(/\/.*$|\.xml$/, '');

/** The release as a draft of startFeeds.ts, with its address in every file. */
function mergeDraft(r: DropRelease, base: StartDraft, names: ReadonlySet<string>): StartDraft {
  const artist = r.artist.trim();
  const draft: StartDraft = {
    ...base,
    step: 'online',
    artistName: artist,
    artistText: r.artistText.trim(),
    kind: isAlbum(r) ? 'album' : 'song',
    albumTitle: r.title.trim(),
    releaseText: r.about.trim() || automaticText(releaseName(r), artist),
    language: r.language,
    website: webAddress(r.website),
    supportUrl: webAddress(r.supportUrl),
    lightningAddress: r.lightning,
    ownSupportUrl: r.ownSupportUrl === undefined || webAddress(r.ownSupportUrl) === webAddress(r.supportUrl) ? undefined : webAddress(r.ownSupportUrl),
    ownLightningAddress: r.ownLightning === undefined || r.ownLightning.trim() === r.lightning.trim() ? undefined : r.ownLightning,
    // One address and the support of MSP, no more (Chad, 2026-12-27). A copy that somebody else made could hold another payee, which no page shows.
    sharers: [],
    place: 'folder',
    folderUrl: musicFolderUrl(r.site),
    songs: r.songs.map(song => ({
      guid: song.id, title: song.title.trim(), mp3Url: '', duration: secondsToHHMMSS(Math.round(song.seconds)),
      fileSize: String(song.file.size), explicit: song.explicit, coverUrl: '', sharers: null
    }))
  };
  if (!draft.releaseFile) {
    // Only a to z, 0 to 9 and dashes (Chad, 2026-12-28). Two releases can have the same title, and a title can have none of these letters.
    const folders = new Set([...names].map(releaseFolder));
    const plain = toFileNamePart(releaseTitle(draft), { maxLength: 100, fallback: `${draft.kind}-${draft.releaseFeedGuid.slice(0, 8)}` });
    let name = plain;
    for (let n = 2; folders.has(name); n += 1) name = `${plain}-${n}`;
    draft.releaseFile = `${name}/${name}.xml`;
  }
  // The songs have a folder of their own: the next release never writes over them.
  const own = releaseFolder(draft.releaseFile);
  const folder = `${draft.folderUrl}/${own}`;
  const files = songFiles(r, base, name => names.has(`${own}/${name}`));
  return {
    ...draft,
    // One file for all releases, beside the artist page.
    photoUrl: r.photo ? `${draft.folderUrl}/${pictureFile('artist-photo', r.photo)}` : '',
    coverUrl: r.cover ? `${folder}/${pictureFile('art', r.cover)}` : '',
    songs: draft.songs.map((song, i) => ({ ...song, mp3Url: `${folder}/${files[i]}` }))
  };
}

/** What is missing or wrong on the page of the artist, by field, in the order of the page. */
export function artistProblems(r: DropRelease, base: StartDraft): Record<string, string> {
  const draft = { ...base, website: webAddress(r.website), supportUrl: webAddress(r.supportUrl), lightningAddress: r.lightning };
  const problems = [...stepProblems(draft, 'you').filter(({ field }) => field === 'website'), ...stepProblems(draft, 'support')];
  // Words are no address. The message of stepProblems() is about the name of a file.
  const words = (['website', 'supportUrl'] as const).filter(field => /\s/.test(draft[field])).map(field => [field, 'This is not a web address. It looks like this: yourband.com']);
  return { ...(r.artist.trim() ? {} : { artist: 'Type your artist name.' }), ...Object.fromEntries(problems.map(({ field, message }) => [field, message])), ...Object.fromEntries(words) };
}

/** The same for the support that this release has of its own, on its page. What it has from the artist page is corrected there. */
export function ownSupportProblems(r: DropRelease, base: StartDraft): Record<string, string> {
  const { supportUrl, lightningAddress } = artistProblems({ ...r, supportUrl: r.ownSupportUrl ?? '', lightning: r.ownLightning ?? '' }, base);
  return { ...(supportUrl ? { supportUrl } : {}), ...(lightningAddress ? { lightningAddress } : {}) };
}

/** The draft as the download fixes it: file names that stay, and a new date only when the files changed. `names`: the paths that something else has: the feeds of the other releases, and what the storage has. */
export function takeDraft(r: DropRelease, base: StartDraft, now = new Date(), names: ReadonlySet<string> = new Set()): StartDraft {
  const draft = editDraft(base, mergeDraft(r, base, names), now);
  // The photo and the text of the artist are only on the artist page, which has its own date (takeCatalog).
  const { changedAt, told } = base;
  if (draft.changedAt !== changedAt && buildStartFeeds({ ...draft, changedAt }).releaseXml === buildStartFeeds(base).releaseXml) Object.assign(draft, { changedAt, told });
  // Last, and only when they are there: sameContent() compares the text of the drafts.
  const { ownSupportUrl, ownLightningAddress, ...rest } = draft;
  return { ...rest, ...takenFiles(draft), ...(ownSupportUrl === undefined ? {} : { ownSupportUrl }), ...(ownLightningAddress === undefined ? {} : { ownLightningAddress }) };
}

/** Was this draft downloaded? Then its files can be online, and its GUIDs and names must stay. */
export const isTaken = (draft: StartDraft): boolean => draft.releaseFile !== '';

/** Each file of the ZIP that is not a feed: its path in the ZIP comes from its address, so that they agree. */
export function mediaPaths(r: DropRelease, draft: StartDraft): { path: string; file: Blob | StoredFile }[] {
  const pathOf = (url: string) => `${MUSIC_FOLDER}${url.slice(draft.folderUrl.length)}`;
  return [
    ...r.songs.map((song, i) => ({ path: pathOf(draft.songs[i].mp3Url), file: song.file })),
    ...(r.cover ? [{ path: pathOf(draft.coverUrl), file: r.cover.file }] : [])
  ];
}

const withUrl = (file: DropSong['file']): Pick<DropSong, 'file' | 'url'> => ({ file, url: file instanceof Blob ? URL.createObjectURL(file) : file.at });

/** A downloaded release with its files again, to change it. The order of `songs` is the order of the draft. */
export function releaseOf(draft: StartDraft, songs: DropSong['file'][], cover: DropCover, photo: DropCover | null): DropRelease {
  const name = draft.kind === 'album' ? draft.albumTitle : draft.songs[0].title;
  return {
    artist: draft.artistName,
    artistText: draft.artistText,
    photo: photo && { ...photo, id: pictureId(draft.photoUrl) ?? photo.id },
    title: draft.albumTitle,
    about: draft.releaseText === automaticText(name, draft.artistName) ? '' : draft.releaseText,
    cover: { ...cover, id: pictureId(draft.coverUrl) ?? cover.id },
    songs: draft.songs.map((song, i) => ({
      id: song.guid, title: song.title, guessed: false, explicit: song.explicit, seconds: hhmmssToSeconds(song.duration) ?? 0,
      ...withUrl(songs[i])
    })),
    language: draft.language,
    website: draft.website,
    supportUrl: draft.supportUrl,
    lightning: draft.lightningAddress,
    ...(draft.ownSupportUrl === undefined ? {} : { ownSupportUrl: draft.ownSupportUrl }),
    ...(draft.ownLightningAddress === undefined ? {} : { ownLightning: draft.ownLightningAddress }),
    site: draft.folderUrl
  };
}
