// Workshop try-outs (branch workshop-easier, never merges). One release that lives in the browser:
// files from the artist's computer, read here and sent nowhere, and the two feeds made from them.
import { createStartDraft, buildStartFeeds, startFileNames, stepProblems, type StartDraft } from '../../utils/startFeeds';
import { secondsToHHMMSS } from '../../utils/audioUtils';
import { toFileNamePart } from '../../utils/downloadName';
import { hasEditorWork } from '../../utils/editorWork';
import { albumStorage, feedTypeStorage, pendingHostedStorage, publisherStorage, welcomeStorage } from '../../utils/storage';

export interface Song {
  id: string;
  title: string;
  /** The title came from the file name, and nobody has looked at it yet. */
  guessed: boolean;
  seconds: number;
  file: File;
  url: string;
}

export interface Cover { file: Blob; url: string; width: number; height: number; fromSong: boolean }

export interface Release {
  /** GUIDs and dates, made once. */
  base: StartDraft;
  artist: string;
  title: string;
  about: string;
  cover: Cover | null;
  songs: Song[];
  supportUrl: string;
  lightning: string;
  noSupport: boolean;
  /** Where on the website the folder goes. */
  place: string;
  /** The artist's own storage at Cloudflare that MSP sets up, or a website that they run themselves. */
  home: 'cloudflare' | 'own';
  /** The pretend set-up at Cloudflare: 0 nothing, 1 account, 2 storage, 3 MSP may set it up. */
  setUp: number;
  /** The artist's own domain, if they have one. */
  domain: string;
}

export const emptyRelease = (): Release => ({
  base: createStartDraft(navigator.language),
  artist: '', title: '', about: '', cover: null, songs: [], supportUrl: '', lightning: '', noSupport: false, place: '', home: 'cloudflare', setUp: 0, domain: ''
});

export const SAMPLE = {
  artist: 'Nora and the Porch Lamps',
  title: 'Small Hours',
  about: 'Three quiet songs, recorded on the back porch after everybody went to bed.',
  cover: '/workshop/cover.jpg',
  songs: [
    { file: '01 First Light.mp3', title: 'First Light', seconds: 48 },
    { file: '02 Slow Train Home.mp3', title: 'Slow Train Home', seconds: 43 },
    { file: '03 kitchen_radio.mp3', title: 'Kitchen Radio', seconds: 46 }
  ]
};

/** The sample songs as files, for a visitor who has none at hand. */
export const sampleFiles = (): Promise<File[]> => Promise.all(SAMPLE.songs.map(async ({ file }) =>
  new File([await (await fetch(`/workshop/${encodeURIComponent(file)}`)).blob()], file, { type: 'audio/mpeg' })));
export const sampleCover = async (): Promise<File> =>
  new File([await (await fetch(SAMPLE.cover)).blob()], 'cover.jpg', { type: 'image/jpeg' });

export const releaseName = (r: Release): string => r.title.trim() || (r.songs.length === 1 ? r.songs[0].title.trim() : '');
export const isSingle = (r: Release): boolean => r.songs.length === 1 && releaseName(r) === r.songs[0].title.trim();
export const word = (r: Release): 'song' | 'album' => (isSingle(r) ? 'song' : 'album');
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

const AUDIO = /\.(mp3|m4a|m4b|aac|flac|wav|opus|oga|ogg|aiff?)$/i;
const IMAGE = /\.(jpe?g|png)$/i;
const isAudio = (f: File) => AUDIO.test(f.name) || (/^audio\//.test(f.type) && !/\.\w+$/.test(f.name));
const isImage = (f: File) => IMAGE.test(f.name) || /^image\/(jpeg|png)$/.test(f.type);

/** Every file of a drop, also those inside a dropped folder. The entries must be taken before the first await. */
export async function droppedFiles(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items].map(item => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  const plain = [...data.files];
  if (!entries.some(entry => entry.isDirectory)) return plain;
  const walk = async (entry: FileSystemEntry): Promise<File[]> => {
    if (entry.isFile) return [await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))];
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
  return (await Promise.all(entries.map(walk))).flat().filter(file => !file.name.startsWith('.'));
}

export async function readCover(file: Blob, fromSong = false): Promise<Cover | null> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
  return { file, url, width: image.naturalWidth, height: image.naturalHeight, fromSong };
}

const playedSeconds = (url: string): Promise<number> => new Promise(done => {
  const audio = new Audio();
  const end = (n: number) => done(Number.isFinite(n) ? n : 0);
  audio.onloadedmetadata = () => end(audio.duration);
  audio.onerror = () => end(0);
  window.setTimeout(() => end(0), 8000);
  audio.src = url;
});

/** "03 kitchen_radio.mp3" -> 3 and "Kitchen radio". */
export function fromFileName(name: string, count: number): { no: number | null; title: string } {
  const bare = name.replace(/\.\w+$/, '').replace(/_/g, ' ').trim();
  const m = /^(\d{1,3})(\s*[.)-]\s*|\s+)(.+)$/.exec(bare);
  const numbered = m && (m[1].startsWith('0') || /[.)-]/.test(m[2]) || Number(m[1]) <= count);
  const title = (numbered ? m[3] : bare).trim();
  return { no: numbered ? Number(m[1]) : null, title: title.charAt(0).toUpperCase() + title.slice(1) };
}

const mostUsed = (values: (string | undefined)[]): string => {
  const counts = new Map<string, number>();
  for (const value of values) if (value?.trim()) counts.set(value.trim(), (counts.get(value.trim()) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

export interface Found { songs: Song[]; artist: string; title: string; cover: Cover | null; notes: string[] }

/** What the files say about themselves. Nothing leaves the browser. */
export async function readFiles(files: File[], have: Song[]): Promise<Found> {
  const audio: File[] = [];
  const known = new Set(have.map(({ file }) => `${file.name} ${file.size}`));
  let twice = 0;
  for (const file of files.filter(isAudio)) {
    const key = `${file.name} ${file.size}`;
    if (known.has(key)) twice += 1;
    else audio.push(file);
    known.add(key);
  }
  const images = files.filter(file => !isAudio(file) && isImage(file));
  const others = files.filter(file => !isAudio(file) && !isImage(file));

  const { parseBlob } = await import('music-metadata');
  const read = await Promise.all(audio.map(async file => {
    const url = URL.createObjectURL(file);
    const meta = await parseBlob(file, { duration: true }).catch(() => null);
    const name = fromFileName(file.name, audio.length + have.length);
    const tag = meta?.common.title?.trim();
    return {
      no: meta?.common.trackNumber ?? name.no ?? Infinity,
      disk: meta?.common.discNumber ?? 1,
      artist: meta?.common.albumArtist || meta?.common.artist,
      album: meta?.common.album,
      picture: meta?.common.picture?.[0],
      song: { id: crypto.randomUUID(), title: tag || name.title, guessed: !tag, seconds: meta?.format.duration || await playedSeconds(url), file, url } satisfies Song
    };
  }));
  const good = read.filter(({ song }) => song.seconds > 0);
  const bad = read.filter(({ song }) => song.seconds <= 0);
  good.sort((a, b) => a.disk - b.disk || (a.no === b.no ? 0 : a.no - b.no) || a.song.file.name.localeCompare(b.song.file.name, undefined, { numeric: true }));

  // A picture with a name like "cover" wins, then the biggest.
  const isCover = (file: File) => /cover|front|folder|art/i.test(file.name);
  const best = [...images].sort((a, b) => Number(isCover(b)) - Number(isCover(a)) || b.size - a.size)[0];
  let cover = best ? await readCover(best) : null;
  const picture = good.find(one => one.picture)?.picture;
  if (!cover && picture) cover = await readCover(new Blob([new Uint8Array(picture.data)], { type: picture.format }), true);

  const list = (some: string[]) => some.slice(0, 3).join(', ') + (some.length > 3 ? ` and ${some.length - 3} more` : '');
  const notes: string[] = [];
  if (others.length > 0) notes.push(`Left out, because it is no song and no picture: ${list(others.map(f => f.name))}.`);
  if (bad.length > 0) notes.push(`This browser cannot play: ${list(bad.map(one => one.song.file.name))}. Use an MP3.`);
  if (twice > 0) notes.push(twice === 1 ? 'One song was in the list already.' : `${twice} songs were in the list already.`);
  if (best && !cover) notes.push(`This picture does not open: ${best.name}.`);
  if (images.length > 1) notes.push(`You gave ${images.length} pictures. MSP uses ${best.name} as the cover.`);
  const big = good.filter(one => /\.(wav|aiff?)$/i.test(one.song.file.name));
  if (big.length > 0) notes.push(`${list(big.map(one => one.song.file.name))}: this kind of file is very big, so it starts slowly on a phone. An MP3 is better.`);
  return { songs: good.map(one => one.song), artist: mostUsed(good.map(one => one.artist)), title: mostUsed(good.map(one => one.album)), cover, notes };
}

/** New songs come after the present ones. What the artist typed stays. */
export function withFound(r: Release, found: Found): Release {
  return {
    ...r,
    songs: [...r.songs, ...found.songs],
    artist: r.artist.trim() ? r.artist : found.artist,
    title: r.title.trim() ? r.title : found.title,
    cover: found.cover && (!r.cover || !found.cover.fromSong) ? found.cover : r.cover
  };
}

const extension = (name: string, fallback: string): string => /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? fallback;
export const songFileName = (r: Release, i: number): string =>
  `${String(i + 1).padStart(2, '0')}-${toFileNamePart(r.songs[i].title, { fallback: 'song' })}.${extension(r.songs[i].file.name, 'mp3')}`;
export const coverFileName = (r: Release): string => `cover.${r.cover?.file.type === 'image/png' ? 'png' : 'jpg'}`;
export const folderName = (r: Release): string => toFileNamePart(releaseName(r), { fallback: 'my-music' });
/** The free address that Cloudflare gives: a name for the storage, then the name of the account. */
export const freeAddress = (r: Release): string => `https://music.${toFileNamePart(r.artist, { fallback: 'my-name' }).slice(0, 50).replace(/-+$/, '')}.workers.dev`;
/** What was typed as a domain, as an address: "music.example.com" is enough. */
const domainName = (r: Release): string => r.domain.trim().replace(/^https:\/\//i, '').replace(/\/+$/, '').toLowerCase();
export const isDomain = (r: Release): boolean => /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domainName(r));
const placeOf = (r: Release): string => (r.home === 'own' ? r.place.trim() : r.setUp < 3 ? '' : r.domain.trim() ? `https://${domainName(r)}` : freeAddress(r));
export const folderUrl = (r: Release): string => (placeOf(r) ? `${placeOf(r).replace(/\/+$/, '')}/${folderName(r)}` : '');

/** The same draft as /start has at its page 5, so the same code makes the feeds. */
export function toDraft(r: Release): StartDraft {
  const folder = folderUrl(r);
  const at = (name: string) => (folder ? `${folder}/${name}` : '');
  const artist = r.artist.trim();
  return {
    ...r.base,
    artistName: artist,
    kind: isSingle(r) ? 'song' : 'album',
    albumTitle: releaseName(r),
    coverUrl: r.cover ? at(coverFileName(r)) : '',
    releaseText: r.about.trim() || `${releaseName(r)} by ${artist}`,
    songs: r.songs.map((song, i) => ({
      guid: song.id, title: song.title, mp3Url: at(songFileName(r, i)), duration: secondsToHHMMSS(Math.round(song.seconds)),
      fileSize: String(song.file.size), explicit: false, coverUrl: '', sharers: null
    })),
    supportUrl: r.supportUrl, lightningAddress: r.lightning,
    place: folder ? 'folder' : '', folderUrl: folder
  };
}

export const problemOf = (r: Release, step: 'support' | 'check', field: string): string | undefined =>
  stepProblems(toDraft(r), step).find(problem => problem.field === field)?.message;

/** One ZIP with the songs, the cover, both feeds and a short text. The songs are copied as they are. */
export async function makeBundle(r: Release): Promise<{ blob: Blob; name: string; files: string[] }> {
  const { Zip, ZipPassThrough, strToU8 } = await import('fflate');
  const draft = toDraft(r);
  const feeds = buildStartFeeds(draft);
  const names = startFileNames(draft);
  const folder = folderName(r);
  const note = [
    `${releaseName(r)} by ${r.artist.trim()}`, '',
    `1. Upload this whole folder (${folder}) to your website, so that its address is:`, `   ${folderUrl(r)}`,
    '2. Do not change the names of the files.', '3. Go back to MSP and press "Check my files".', ''
  ].join('\r\n');
  const files: [string, Blob][] = [
    ...r.songs.map((song, i): [string, Blob] => [songFileName(r, i), song.file]),
    ...(r.cover ? [[coverFileName(r), r.cover.file] as [string, Blob]] : []),
    [names.release, new Blob([feeds.releaseXml])],
    [names.artist, new Blob([feeds.artistXml])],
    ['READ ME FIRST.txt', new Blob([strToU8(note)])]
  ];
  const parts: BlobPart[] = [];
  let failed: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else parts.push(new Uint8Array(chunk));
  });
  for (const [name, blob] of files) {
    const entry = new ZipPassThrough(`${folder}/${name}`);
    zip.add(entry);
    const reader = blob.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      entry.push(new Uint8Array(value));
    }
    entry.push(new Uint8Array(0), true);
  }
  zip.end();
  if (failed) throw failed;
  return { blob: new Blob(parts, { type: 'application/zip' }), name: `${folder}.zip`, files: files.map(([name]) => name) };
}

/** Puts the release in the editor's own drafts and opens the editor in a new tab. */
export function openInEditor(r: Release): boolean {
  const { album, publisher } = buildStartFeeds(toDraft(r));
  const old = albumStorage.load();
  const oldPublisher = publisherStorage.load();
  const other = (hasEditorWork(old, null) && old?.podcastGuid !== album.podcastGuid) || (hasEditorWork(null, oldPublisher) && oldPublisher?.podcastGuid !== publisher.podcastGuid);
  if (other && !window.confirm(`The editor holds other work in this browser${old?.title ? `: ${old.title}` : ''}. Replace it with your new ${word(r)}?`)) return true;
  if (!albumStorage.save(album) || !publisherStorage.save(publisher) || !feedTypeStorage.save('album')) return false;
  pendingHostedStorage.clear();
  welcomeStorage.markSeen();
  window.open('/editor', '_blank');
  return true;
}
