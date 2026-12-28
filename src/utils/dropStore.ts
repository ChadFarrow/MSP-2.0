// "Add your songs" (/add): keeps the artist's music in this browser, songs included, until it is in their storage. After that it keeps the texts and the art.
// IndexedDB, because localStorage holds no files. Each file is written once: a song never changes, only its title.
import { NO_MUSIC, type Music } from './dropCatalog';
import type { DropCover, DropRelease, DropSong, StoredFile } from './dropRelease';

const NAME = 'msp2-music';
const open = (): Promise<IDBDatabase> => new Promise((ok, no) => {
  const request = indexedDB.open(NAME, 1);
  request.onupgradeneeded = () => { request.result.createObjectStore('music'); request.result.createObjectStore('files'); };
  request.onsuccess = () => ok(request.result);
  request.onerror = () => no(request.error);
});
const answer = <T>(request: IDBRequest<T>): Promise<T> => new Promise((ok, no) => {
  request.onsuccess = () => ok(request.result);
  request.onerror = () => no(request.error);
});

type StoredRelease = Omit<DropRelease, 'songs' | 'cover' | 'photo'> & { photo?: Omit<DropCover, 'file' | 'url'> | null; songs: (Omit<DropSong, 'file' | 'url'> & { file?: StoredFile })[]; cover: Omit<DropCover, 'file' | 'url'> | null };
type Stored = Omit<Music, 'entries'> & { entries: { base: Music['entries'][number]['base']; r: StoredRelease }[] };

function strip<T extends { file: unknown; url: string }>(part: T): Omit<T, 'file' | 'url'> {
  const { file, url, ...rest } = part;
  void [file, url];
  return rest;
}
/** A song that is in the storage of the artist has no file here, only its address. */
const stripSong = (song: DropSong) => (song.file instanceof Blob ? strip(song) : { ...strip(song), file: song.file });
const coverKey = (cover: { id: string }): string => `cover-${cover.id}`;

export async function loadMusic(): Promise<Music> {
  const db = await open();
  try {
    const store = db.transaction(['music', 'files']);
    const stored = await answer<Stored | undefined>(store.objectStore('music').get('now'));
    if (!stored) return NO_MUSIC;
    const files = store.objectStore('files');
    const withFile = async <T, F extends Blob>(part: T, key: string): Promise<T & { file: F; url: string }> => {
      const file = await answer<F | undefined>(files.get(key));
      if (!file) throw new Error('a file is gone');
      return { ...part, file, url: URL.createObjectURL(file) };
    };
    // One photo for all releases.
    const face = stored.entries[0]?.r.photo;
    const photo = face ? await withFile<typeof face, Blob>(face, coverKey(face)) : null;
    const entries = await Promise.all(stored.entries.map(async ({ base, r }) => {
      const [cover, ...songs] = await Promise.all([
        r.cover && withFile<typeof r.cover, Blob>(r.cover, coverKey(r.cover)),
        ...r.songs.map(async (song): Promise<DropSong> => (song.file ? { ...song, file: song.file, url: song.file.at } : withFile<typeof song, File>(song, song.id)))
      ]);
      // Music from before 2026-12-28 has no website, text or photo of the artist.
      return { base, r: { ...r, website: r.website ?? '', artistText: r.artistText ?? '', photo, cover, songs: songs as DropSong[] } };
    }));
    return { ...stored, entries };
  } finally {
    db.close();
  }
}

/** Also deletes the files of songs that are no longer there. */
export async function saveMusic(music: Music): Promise<void> {
  const db = await open();
  try {
    const work = db.transaction(['music', 'files'], 'readwrite');
    const done = new Promise<void>((ok, no) => { work.oncomplete = () => ok(); work.onabort = () => no(work.error); });
    const files = work.objectStore('files');
    const wanted = new Map(music.entries.flatMap(({ r }) => [...r.songs.flatMap(({ id, file }): [string, Blob][] => (file instanceof Blob ? [[id, file]] : [])), ...[r.cover, r.photo].flatMap((picture): [string, Blob][] => (picture ? [[coverKey(picture), picture.file]] : []))]));
    const stored: Stored = { ...music, entries: music.entries.map(({ base, r }) => ({ base, r: { ...r, cover: r.cover && strip(r.cover), photo: r.photo && strip(r.photo), songs: r.songs.map(stripSong) } })) };
    if (music.entries.length > 0 || music.last || music.site) work.objectStore('music').put(stored, 'now');
    else work.objectStore('music').delete('now');
    const have = new Set(await answer(files.getAllKeys()) as string[]);
    for (const key of have) if (!wanted.has(key)) files.delete(key);
    for (const [key, file] of wanted) if (!have.has(key)) files.put(file, key);
    await done;
  } finally {
    db.close();
  }
}

/**
 * Only one tab keeps the music: two would write over each other. The newest tab gets it, because that is where the artist looks:
 * the guide opens in a tab of its own, and its links open this page again. `lost` runs in the older tab.
 */
let owner = false;
let asked: Promise<void> | null = null;
export const ownsMusic = (): boolean => owner;
export const takeMusic = (lost: () => void): Promise<void> => (asked ??= new Promise(ok => {
  const mine = () => { owner = true; ok(); };
  if (!navigator.locks) return mine();
  navigator.locks.request(NAME, { steal: true }, () => { mine(); return new Promise<void>(() => {}); }).catch(() => {
    // Before it had the lock: this browser gives none. After: a newer tab took it.
    if (!owner) return mine();
    owner = false;
    lost();
  });
}));
