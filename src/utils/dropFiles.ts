// "Add your songs" (/add): reads the files that the artist gives. Nothing leaves the browser.
import { ARTWORK_MAX_PX } from './artworkSize';
import type { DropCover, DropRelease, DropSong } from './dropRelease';

/** Per file. Cloudflare's free plan takes no bigger upload, and a phone would load it slowly. */
export const MAX_FILE_BYTES = 100_000_000;

/** Only MP3: every app plays it (Chad, 2026-12-24). A better version of a song can come later, as an alternate enclosure. */
export const SONG = /\.mp3$/i;
/** Other sound. The page names no other format, it only asks for an MP3. */
const OTHER_SOUND = /\.(wav|wave|aiff?|aifc|flac|m4a|aac|ogg|oga|opus|wma|alac)$/i;
export const PICTURE = /\.(jpe?g|png)$/i;
export const SONG_TYPES = '.mp3,audio/mpeg';
export const PICTURE_TYPES = '.jpg,.jpeg,.png,image/jpeg,image/png';

/** Can this browser choose a folder? The property alone does not say it: phones had it for years without an effect. iOS can since 18.4, Chrome for Android since 132 (MDN). */
export function canPickFolder(agent = navigator.userAgent, touches = navigator.maxTouchPoints): boolean {
  // An iPad says that it is a Mac, but no Mac has a touch screen.
  const ios = /(?:iPhone|iPad|iPod).*? OS (\d+)_(\d+)/.exec(agent) ?? (touches > 1 ? /Macintosh.* Version\/(\d+)\.(\d+)/.exec(agent) : null);
  if (ios) return Number(ios[1]) > 18 || (ios[1] === '18' && Number(ios[2]) >= 4);
  return !agent.includes('Android') || Number(/ Chrome\/(\d+)/.exec(agent)?.[1] ?? 0) >= 132;
}

/** Every file of a drop, also those inside a dropped folder. The entries must be taken before the first await. */
export async function droppedFiles(data: DataTransfer): Promise<{ path: string; file: File }[]> {
  const entries = [...data.items].map(item => item.webkitGetAsEntry?.()).filter((entry): entry is FileSystemEntry => !!entry);
  const plain = [...data.files];
  if (!entries.some(entry => entry.isDirectory)) return plain.map(file => ({ path: file.name, file }));
  const walk = async (entry: FileSystemEntry): Promise<{ path: string; file: File }[]> => {
    if (entry.isFile) return [{ path: entry.fullPath, file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)) }];
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const all: FileSystemEntry[] = [];
    // readEntries() gives at most 100 at a time.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (some.length === 0) break;
      all.push(...some);
    }
    return (await Promise.all(all.map(walk))).flat();
  };
  return (await Promise.all(entries.map(walk))).flat();
}

/** "03 kitchen_radio.mp3" -> 3 and "Kitchen radio". `count` tells "7 Rings" from a track number. */
export function fromFileName(name: string, count: number): { no: number | null; title: string } {
  const bare = name.replace(/\.\w+$/, '').replace(/_/g, ' ').trim();
  const match = /^(\d{1,3})(\s*[.)-]\s*|\s+)(.+)$/.exec(bare);
  const numbered = match && (match[1].startsWith('0') || /[.)-]/.test(match[2]) || Number(match[1]) <= count);
  const title = (numbered ? match[3] : bare).trim();
  return { no: numbered ? Number(match[1]) : null, title: title.charAt(0).toUpperCase() + title.slice(1) };
}

export async function readCover(file: Blob, fromSong: boolean): Promise<DropCover | null> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
  return { id: crypto.randomUUID().slice(0, 8), file, url, width: image.naturalWidth, height: image.naturalHeight, fromSong };
}

/** The photo of the artist, or what is wrong with the file. */
export async function readPhoto(files: File[]): Promise<{ photo: DropCover } | { problem: string }> {
  const file = files.find(({ name }) => PICTURE.test(name));
  if (!file) return { problem: 'Choose a JPG or PNG picture.' };
  const photo = file.size > MAX_FILE_BYTES ? null : await readCover(file, false);
  return photo ? { photo } : { problem: `This picture does not open: ${file.name}.` };
}

/** The middle of a picture that is not square, as a JPG. */
export async function squareCover(cover: DropCover): Promise<DropCover | null> {
  const side = Math.min(cover.width, cover.height, ARTWORK_MAX_PX);
  const cut = Math.min(cover.width, cover.height);
  const image = new Image();
  image.src = cover.url;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: side, height: side });
  canvas.getContext('2d')?.drawImage(image, (cover.width - cut) / 2, (cover.height - cut) / 2, cut, cut, 0, 0, side, side);
  const file = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.92));
  return file && readCover(file, false);
}

/** The length of a file whose own data does not say it. 0 when the browser cannot play it. */
const playedSeconds = (url: string): Promise<number> => new Promise(done => {
  const audio = new Audio();
  const timer = setTimeout(() => done(0), 8000);
  const end = (seconds: number) => { clearTimeout(timer); done(Number.isFinite(seconds) ? seconds : 0); };
  audio.onloadedmetadata = () => end(audio.duration);
  audio.onerror = () => end(0);
  audio.src = url;
});

const mostUsed = (values: (string | undefined)[]): string => {
  const counts = new Map<string, number>();
  for (const value of values.map(one => one?.trim())) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

export interface FoundFiles {
  songs: DropSong[];
  artist: string;
  title: string;
  cover: DropCover | null;
  /** What MSP left out, and why. */
  notes: string[];
}

const names = (files: { name: string }[]): string =>
  files.slice(0, 3).map(file => file.name).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');

/** What the files say about themselves: titles, order, artist and cover. */
export async function readFiles(given: File[], have: DropSong[]): Promise<FoundFiles> {
  // .DS_Store and the "._" files of a Mac are not the artist's.
  const files = given.filter(file => !file.name.startsWith('.') && !/^(thumbs\.db|desktop\.ini)$/i.test(file.name));
  const otherSound = files.filter(file => OTHER_SOUND.test(file.name));
  const big = files.filter(file => (SONG.test(file.name) || PICTURE.test(file.name)) && file.size > MAX_FILE_BYTES);
  const known = new Set(have.map(({ file }) => `${file.name} ${file.size}`));
  // In the storage a song has another name.
  const stored = new Set(have.flatMap(({ file }) => (file instanceof Blob ? [] : [file.size])));
  let twice = 0;
  const audio = files.filter(file => SONG.test(file.name) && !big.includes(file)).filter(file => {
    const key = `${file.name} ${file.size}`;
    const isNew = !known.has(key) && !stored.has(file.size);
    if (!isNew) twice += 1;
    known.add(key);
    return isNew;
  });
  const pictures = files.filter(file => PICTURE.test(file.name) && !big.includes(file));
  const others = files.filter(file => ![SONG, OTHER_SOUND, PICTURE].some(kind => kind.test(file.name)));

  // When every name starts with a number, those are track numbers, however high.
  const count = audio.length > 1 && audio.every(file => /^\d{1,3}\D/.test(file.name)) ? 999 : audio.length + have.length;
  const { parseBlob } = await import('music-metadata');
  const read = await Promise.all(audio.map(async file => {
    const meta = await parseBlob(file, { duration: true }).catch(() => null);
    const url = URL.createObjectURL(file);
    const name = fromFileName(file.name, count);
    const tag = meta?.common.title?.trim();
    return {
      no: meta?.common.trackNumber ?? name.no ?? Infinity,
      disk: meta?.common.discNumber ?? 1,
      artist: meta?.common.albumArtist || meta?.common.artist,
      album: meta?.common.album,
      picture: meta?.common.picture?.find(one => /^image\/(jpe?g|png)$/i.test(one.format)),
      // Another format with the name of an MP3.
      disguised: !!meta?.format.container && meta.format.container !== 'MPEG',
      song: {
        id: crypto.randomUUID(), title: tag || name.title, guessed: !tag, explicit: false,
        seconds: meta?.format.duration || await playedSeconds(url), file, url
      } satisfies DropSong
    };
  }));
  otherSound.push(...audio.filter((_, i) => read[i].disguised));
  const good = read.filter(one => !one.disguised && one.song.seconds > 0);
  const bad = read.filter(one => !one.disguised && one.song.seconds <= 0);
  for (const one of read) if (!good.includes(one)) URL.revokeObjectURL(one.song.url);
  good.sort((a, b) => a.disk - b.disk || (a.no === b.no ? 0 : a.no - b.no) || a.song.file.name.localeCompare(b.song.file.name, undefined, { numeric: true }));

  // A picture with a name like "cover" wins, then the biggest.
  const isCover = (file: File) => /cover|front|folder|art/i.test(file.name);
  const best = [...pictures].sort((a, b) => Number(isCover(b)) - Number(isCover(a)) || b.size - a.size)[0];
  let cover = best ? await readCover(best, false) : null;
  const picture = good.find(one => one.picture)?.picture;
  if (!cover && picture) cover = await readCover(new Blob([new Uint8Array(picture.data)], { type: /png/i.test(picture.format) ? 'image/png' : 'image/jpeg' }), true);

  const notes: string[] = [];
  if (otherSound.length > 0) notes.push(`Left out: ${names(otherSound)}. MSP takes songs as MP3 files. Save ${otherSound.length === 1 ? 'the song' : 'the songs'} as MP3, best at 320 kbps, then add ${otherSound.length === 1 ? 'it' : 'them'} here.`);
  if (big.length > 0) notes.push(`Left out: ${names(big)}. A file can be 100 MB at most.`);
  if (bad.length > 0) notes.push(`Left out: ${names(bad.map(one => one.song.file))}. MSP cannot read this as a song. Try an MP3.`);
  if (others.length > 0) notes.push(`Left out: ${names(others)}. Use MP3 for songs, and JPG or PNG for art.`);
  if (twice > 0) notes.push(twice === 1 ? 'One song was in the list already.' : `${twice} songs were in the list already.`);
  if (best && (!cover || cover.fromSong)) notes.push(`This picture does not open: ${best.name}.`);
  else if (pictures.length > 1) notes.push(`You gave ${pictures.length} pictures. MSP uses ${best.name} as the art.`);
  return { songs: good.map(one => one.song), artist: mostUsed(good.map(one => one.artist)), title: mostUsed(good.map(one => one.album)), cover, notes };
}

/** Only this song of what MSP found. The art stays. */
export function withOne(found: FoundFiles, id: string): FoundFiles {
  for (const song of found.songs) if (song.id !== id) URL.revokeObjectURL(song.url);
  return { ...found, songs: found.songs.filter(song => song.id === id) };
}

/** New songs come after the present ones. What the artist typed stays. */
export function withFound(r: DropRelease, found: FoundFiles): DropRelease {
  return {
    ...r,
    songs: [...r.songs, ...found.songs],
    artist: r.artist.trim() ? r.artist : found.artist,
    title: r.title.trim() ? r.title : found.title,
    cover: found.cover && (!r.cover || !found.cover.fromSong) ? found.cover : r.cover
  };
}
