// "Drop your songs" (/drop): a release made from the files on the artist's computer.
//
// This module only turns what the files say into a StartDraft, the same draft that /start
// has at its last page. startFeeds.ts makes the feeds from it: put no feed rule here.
import { secondsToHHMMSS } from './audioUtils';
import { toFileNamePart } from './downloadName';
import { editDraft, startFileNames, stepProblems, takenFiles, UNREAD_SIZE, type StartDraft } from './startFeeds';
import { normalizeFeedUrl } from './urlValidation';

export interface DropSong {
  /** Also the GUID of the song in the feed. */
  id: string;
  title: string;
  /** The title came from the file name, and nobody has looked at it yet. */
  guessed: boolean;
  explicit: boolean;
  seconds: number;
  file: File;
  /** An object URL, to play the song on the page. */
  url: string;
}

export interface DropCover {
  file: Blob;
  url: string;
  width: number;
  height: number;
  /** Found inside a song, not given as a picture. */
  fromSong: boolean;
}

export interface DropRelease {
  artist: string;
  /** Of an album. One song has its own title. */
  title: string;
  about: string;
  cover: DropCover | null;
  songs: DropSong[];
  language: string;
  supportUrl: string;
  lightning: string;
  /** The artist's website, as typed. The folder MUSIC_FOLDER goes there. */
  site: string;
}

/** The one folder that the artist uploads. The next release goes in it too. */
export const MUSIC_FOLDER = 'music';

export const emptyRelease = (base: StartDraft): DropRelease =>
  ({ artist: '', title: '', about: '', cover: null, songs: [], language: base.language, supportUrl: '', lightning: '', site: '' });

export const isAlbum = (r: DropRelease): boolean => r.songs.length > 1;
export const releaseName = (r: DropRelease): string => (isAlbum(r) ? r.title : r.songs[0]?.title ?? '').trim();
export const releaseNoun = (r: DropRelease): 'song' | 'album' => (isAlbum(r) ? 'album' : 'song');

/** What is still missing on the first page, by the id of its field, in the order of the page. */
export function missingFields(r: DropRelease): string[] {
  return [
    ...(r.artist.trim() ? [] : ['artist']),
    ...(isAlbum(r) && !r.title.trim() ? ['title'] : []),
    ...(r.cover ? [] : ['cover']),
    ...r.songs.filter(song => !song.title.trim()).map(song => `song-${song.id}`)
  ];
}

const extension = (name: string): string => /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? 'mp3';
const songFile = (song: DropSong, i: number): string =>
  `${String(i + 1).padStart(2, '0')}-${toFileNamePart(song.title, { fallback: 'song' })}.${extension(song.file.name)}`;
const coverFile = (cover: DropCover): string => `cover.${cover.file.type === 'image/png' ? 'png' : 'jpg'}`;

/** The address of the folder that the artist uploads, or '' for no address. "example.com" is enough. */
export function musicFolderUrl(site: string): string {
  const typed = normalizeFeedUrl(site).replace(/\/+$/, '');
  if (!typed) return '';
  const url = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  return url.endsWith(`/${MUSIC_FOLDER}`) ? url : `${url}/${MUSIC_FOLDER}`;
}

/** What is wrong with the address of the website, or null. */
export function siteProblem(site: string, base: StartDraft): string | null {
  const folderUrl = musicFolderUrl(site);
  if (!folderUrl) return 'Type the address of your website.';
  // The address of a page or a file, before the folder is put behind it.
  const typed = stepProblems({ ...base, place: 'folder', folderUrl: folderUrl.slice(0, -MUSIC_FOLDER.length - 1) }, 'check')[0];
  if (typed) return typed.message;
  return new URL(folderUrl).hostname.includes('.') ? null : 'This address is not complete. It looks like this: https://yourwebsite.com';
}

/** The release as a draft of startFeeds.ts, with its address in every file. */
function mergeDraft(r: DropRelease, base: StartDraft): StartDraft {
  const artist = r.artist.trim();
  const draft: StartDraft = {
    ...base,
    step: 'online',
    artistName: artist,
    kind: isAlbum(r) ? 'album' : 'song',
    albumTitle: r.title.trim(),
    releaseText: r.about.trim() || `${releaseName(r)} by ${artist}`,
    language: r.language,
    supportUrl: normalizeFeedUrl(r.supportUrl),
    lightningAddress: r.lightning,
    place: 'folder',
    folderUrl: musicFolderUrl(r.site),
    songs: r.songs.map(song => ({
      guid: song.id, title: song.title.trim(), mp3Url: '', duration: secondsToHHMMSS(Math.round(song.seconds)),
      fileSize: String(song.file.size), explicit: song.explicit, coverUrl: '', sharers: null
    }))
  };
  // The songs have a folder of their own, with the name of the feed: the next release never writes over them.
  const folder = `${draft.folderUrl}/${mediaFolder(draft)}`;
  return {
    ...draft,
    coverUrl: r.cover ? `${folder}/${coverFile(r.cover)}` : '',
    songs: draft.songs.map((song, i) => ({ ...song, mp3Url: `${folder}/${songFile(r.songs[i], i)}` }))
  };
}
const mediaFolder = (draft: StartDraft): string => startFileNames(draft).release.replace(/\.xml$/, '');

/** What is wrong with the support link or the Lightning address, by field. */
export function supportProblems(r: DropRelease, base: StartDraft): Record<string, string> {
  return Object.fromEntries(stepProblems({ ...base, supportUrl: r.supportUrl, lightningAddress: r.lightning }, 'support').map(({ field, message }) => [field, message]));
}

/** The draft as the download fixes it: file names that stay, and a new date only when the files changed. */
export function takeDraft(r: DropRelease, base: StartDraft, now = new Date()): StartDraft {
  const draft = editDraft(base, mergeDraft(r, base), now);
  return { ...draft, ...takenFiles(draft) };
}

/** Was this draft downloaded? Then its files can be online, and its GUIDs and names must stay. */
export const isTaken = (draft: StartDraft): boolean => draft.releaseFile !== '';

/** Each file of the ZIP that is not a feed: its path in the ZIP comes from its address, so that they agree. */
export function mediaPaths(r: DropRelease, draft: StartDraft): { path: string; file: Blob }[] {
  const pathOf = (url: string) => `${MUSIC_FOLDER}${url.slice(draft.folderUrl.length)}`;
  return [
    ...r.songs.map((song, i) => ({ path: pathOf(draft.songs[i].mp3Url), file: song.file as Blob })),
    ...(r.cover ? [{ path: pathOf(draft.coverUrl), file: r.cover.file }] : [])
  ];
}

/** The place of each new file in a draft that was downloaded before, found by the size of the file. -1: another song. */
export function matchSongs(files: Pick<File, 'size'>[], draft: StartDraft): number[] {
  const left = new Set(draft.songs.keys());
  return files.map(({ size }) => {
    const found = [...left].find(i => draft.songs[i].fileSize !== UNREAD_SIZE && draft.songs[i].fileSize === String(size)) ?? -1;
    left.delete(found);
    return found;
  });
}

/**
 * The same songs as in a draft that was downloaded before, dropped again: the files are not
 * kept in the browser, but the answers and the GUIDs are. Without this a second visit would
 * make a second release. Null when none of the songs is in the draft.
 */
export function fromDraft(songs: DropSong[], cover: DropCover | null, draft: StartDraft): DropRelease | null {
  const places = matchSongs(songs.map(song => song.file), draft);
  if (places.every(place => place < 0)) return null;
  const known = songs.map((song, i) => ({ song, place: places[i] < 0 ? Infinity : places[i] }));
  known.sort((a, b) => (a.place === b.place ? 0 : a.place - b.place));
  const automatic = `${draft.kind === 'album' ? draft.albumTitle : draft.songs[0].title} by ${draft.artistName}`;
  return {
    artist: draft.artistName,
    title: draft.albumTitle,
    about: draft.releaseText === automatic ? '' : draft.releaseText,
    cover,
    songs: known.map(({ song, place }) => (place === Infinity ? song : {
      ...song, id: draft.songs[place].guid, title: draft.songs[place].title, explicit: draft.songs[place].explicit, guessed: false
    })),
    language: draft.language,
    supportUrl: draft.supportUrl,
    lightning: draft.lightningAddress,
    site: draft.folderUrl
  };
}
