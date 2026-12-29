// "Add your songs" (/add): opens the artist's music again, from their storage, or from the ZIP or its unpacked folder.
import { getAudioMimeType } from './audioUtils';
import { CATALOG_FILE, isSaved, MSP_FOLDER, readCatalog, sameContent, settle, type Catalog, type Music } from './dropCatalog';
import { MAX_FILE_BYTES, PICTURE, readCover, SONG } from './dropFiles';
import { readStored, withKnown } from './dropOnline';
import { MUSIC_FOLDER, musicFolderUrl, releaseOf } from './dropRelease';
import { ARTIST_FILE_NAME as ARTIST_FILE } from './startFeeds';

/** A file with its path inside the ZIP or the folder that the artist gave. */
export interface Given {
  path: string;
  file: File;
}

const mimeType = (name: string): string => (PICTURE.test(name) ? (/png$/i.test(name) ? 'image/png' : 'image/jpeg') : SONG.test(name) ? getAudioMimeType(name) : '');

export const isZip = ({ path }: Given): boolean => /\.zip$/i.test(path);

/** Stops at the size that the ZIP names: a small file can unpack to more than the memory holds. */
const atMost = (bytes: number) => {
  let seen = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      seen += chunk.byteLength;
      if (seen > bytes) throw new Error('a damaged ZIP');
      out.enqueue(chunk);
    }
  });
};

/**
 * The files in a ZIP. MSP writes them uncompressed, so each is a slice of the ZIP and takes no memory.
 * A ZIP that a computer packed again is compressed, which the browser undoes.
 */
export async function unzip(zip: Blob): Promise<Given[]> {
  const end = new DataView(await zip.slice(Math.max(0, zip.size - 65_557)).arrayBuffer());
  let at = end.byteLength - 22;
  while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at -= 1;
  if (at < 0) throw new Error('not a ZIP');
  const count = end.getUint16(at + 10, true);
  const size = end.getUint32(at + 12, true);
  const start = end.getUint32(at + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw new Error('a ZIP64 file');
  const list = new DataView(await zip.slice(start, start + size).arrayBuffer());
  const files: Given[] = [];
  let next = 0;
  for (let i = 0; i < count; i += 1) {
    if (list.getUint32(next, true) !== 0x02014b50) throw new Error('a damaged ZIP');
    const method = list.getUint16(next + 10, true);
    const packed = list.getUint32(next + 20, true);
    const full = list.getUint32(next + 24, true);
    const nameLength = list.getUint16(next + 28, true);
    const offset = list.getUint32(next + 42, true);
    const path = new TextDecoder().decode(new Uint8Array(list.buffer, next + 46, nameLength));
    next += 46 + nameLength + list.getUint16(next + 30, true) + list.getUint16(next + 32, true);
    if (path.endsWith('/') || path.startsWith('__MACOSX/')) continue;
    const name = path.split('/').pop()!;
    const wanted = SONG.test(name) || PICTURE.test(name) || name === CATALOG_FILE;
    let data = new Blob([]);
    if (wanted && full <= MAX_FILE_BYTES) {
      const head = new DataView(await zip.slice(offset, offset + 30).arrayBuffer());
      const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      data = zip.slice(from, from + packed);
      if (method === 8) data = await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(atMost(full))).blob();
      else if (method !== 0) throw new Error('a ZIP with a password or a rare format');
      if (data.size !== full) throw new Error('a damaged ZIP');
    }
    files.push({ path, file: new File([data], name, { type: mimeType(name) }) });
  }
  return files;
}

export type Opened = { music: Music } | { problem: string };

/** The music in these files, or null when they are not from MSP. */
export async function openMusic(given: Given[]): Promise<Opened | null> {
  const found = given.find(({ path }) => path.split('/').pop() === CATALOG_FILE);
  // Without its GUIDs, the same music would become new music.
  if (!found) return given.some(({ path }) => path.split('/').pop() === ARTIST_FILE) ? { problem: `This is only a part of your copy. Open the whole ZIP file, or the folder that has both “${MUSIC_FOLDER}” and “${MSP_FOLDER}” in it.` } : null;
  const catalog = found.file.size > 10_000_000 ? null : await found.file.text().then(text => readCatalog(JSON.parse(text))).catch(() => null);
  if (!catalog) return { problem: 'MSP cannot read this copy of your music. Try an older ZIP file, if you have one.' };
  // A copy from before 2026-12-28 has the list in the music folder.
  const beside = found.path.slice(0, -CATALOG_FILE.length);
  const root = new RegExp(`(^|/)${MSP_FOLDER}/$`).test(beside) ? `${beside.slice(0, -MSP_FOLDER.length - 1)}${MUSIC_FOLDER}/` : beside;
  const files = new Map(given.map(({ path, file }) => [path, file]));
  const missing: string[] = [];
  const fileAt = (url: string, bytes?: number): File | null => {
    const path = root + url.slice(catalog.releases[0].folderUrl.length + 1);
    const file = files.get(path);
    if (file && (bytes === undefined || file.size === bytes)) return file.type ? file : new File([file], file.name, { type: mimeType(file.name) });
    missing.push(path.split('/').slice(-2).join('/'));
    return null;
  };
  const entries: Music['entries'] = [];
  const { photoUrl } = catalog.releases[0];
  const face = photoUrl ? fileAt(photoUrl) : null;
  const photo = face && await readCover(face, false);
  if (face && !photo) missing.push(face.name);
  for (const base of catalog.releases) {
    const songs = base.songs.map(song => fileAt(song.mp3Url, Number(song.fileSize)));
    const picture = fileAt(base.coverUrl);
    const cover = picture && await readCover(picture, false);
    if (picture && !cover) missing.push(picture.name);
    if (cover && songs.every(file => file !== null)) entries.push({ base, r: releaseOf(base, songs, cover, photo) });
  }
  if (missing.length === 0) return { music: { entries, last: catalog, ...(catalog.cloud ? { cloud: catalog.cloud } : {}) } };
  if (photo) URL.revokeObjectURL(photo.url);
  for (const { r } of entries) for (const { url } of [...r.songs, r.cover!]) URL.revokeObjectURL(url);
  return { problem: `This copy is not complete. MSP does not find ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}. Open the whole ZIP file, or the whole folder that came out of it.` };
}

/** The music of the storage at `site`. The songs stay there; only the pictures are loaded. Throws when one of them does not come. */
export async function openStored(catalog: Catalog, site: string): Promise<Music> {
  // The list can name the free address, or a domain of before: it is the same storage.
  const at = (url: string) => musicFolderUrl(site) + url.slice(catalog.releases[0].folderUrl.length);
  const picture = async (url: string) => {
    const response = await fetch(at(url), { signal: AbortSignal.timeout(60_000) });
    const cover = response.ok ? await readCover(new Blob([await response.arrayBuffer()], { type: mimeType(url) }), false) : null;
    if (!cover) throw new Error(`no picture: ${response.status}`);
    return cover;
  };
  const { photoUrl } = catalog.releases[0];
  const photo = photoUrl ? await picture(photoUrl) : null;
  const entries = await Promise.all(catalog.releases.map(async base => {
    const songs = base.songs.map(({ mp3Url, fileSize }) => ({ name: mp3Url.split('/').pop()!, size: Number(fileSize), at: at(mp3Url) }));
    return { base, r: { ...releaseOf(base, songs, await picture(base.coverUrl), photo), site } };
  }));
  return { entries, last: catalog, cloud: site };
}

const wait = (ms: number): Promise<void> => new Promise(ok => { setTimeout(ok, ms); });
const OTHER = 'Your storage has other music than this page, for example from another computer. Open the music of your storage? What you changed here and did not put online is lost. To keep this page, choose Cancel.';

/**
 * After the sign-in: what the page shows from now on. `keep`: what it has. `same`: the storage has the last upload of
 * this page, so its songs need no place here. `ask`: a yes opens the storage over changes that are not online.
 */
export async function openFrom(site: string, have: Music, ask: (question: string) => boolean, pause = wait): Promise<{ music: Music } | { same: Catalog } | { problem: string } | 'keep'> {
  const empty = have.entries.length === 0;
  for (let tries = 1; ; tries += 1) {
    try {
      const there = await readStored(site);
      if (!there) return 'keep';
      if (!empty && sameContent(there, have.last)) return { same: await withKnown(there, have.last) };
      if (!empty && !isSaved(have) && !ask(OTHER)) return 'keep';
      const [music, known] = await Promise.all([openStored(there, site), withKnown(there)]);
      return { music: settle(music, known) };
    } catch {
      // A new address answers only after some time. With music on the page, the upload looks at the storage again.
      if (!empty) return 'keep';
      if (tries === 5) return { problem: 'MSP could not open the music in your storage. Wait some minutes, then sign in again. Do not add your music a second time.' };
      await pause(4000);
    }
  }
}
