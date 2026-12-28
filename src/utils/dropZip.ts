// "Add your songs" (/add): all the music of the artist in one ZIP, to upload and to open again. The songs are copied as they are.
import { artistPageXml, CATALOG_FILE, MSP_FOLDER, zipName, type Catalog, type Entry } from './dropCatalog';
import { bytesOf, MUSIC_FOLDER, mediaPaths, type StoredFile } from './dropRelease';
import { buildStartFeeds, releaseTitle, startFileNames } from './startFeeds';

/** A plain ZIP cannot be bigger than 4 GB. */
export const MAX_ZIP_BYTES = 3_900_000_000;

export interface MusicFile {
  /** Begins with MUSIC_FOLDER, or with MSP_FOLDER for the list of MSP. */
  path: string;
  file: Blob | StoredFile;
  /** For the list on the page. */
  label: string;
}

/** The list alone: after the apps answered, only that changed. */
export const listFile = (catalog: Catalog): MusicFile => ({ path: `${MSP_FOLDER}/${CATALOG_FILE}`, file: new Blob([JSON.stringify(catalog)]), label: 'The list that MSP opens again' });

/** Every file of the folder, the songs first: a feed must not be online before its songs. */
export function musicFiles(entries: Entry[], catalog: Catalog): MusicFile[] {
  const { releases } = catalog;
  const text = (name: string, words: string, label: string) => ({ path: `${MUSIC_FOLDER}/${name}`, file: new Blob([words]), label });
  const artist = entries[0].r.photo;
  const photo = artist ? [{ path: `${MUSIC_FOLDER}/${releases[0].photoUrl.split('/').pop()}`, file: artist.file, label: 'Your photo' }] : [];
  return [
    ...releases.flatMap((draft, i) => mediaPaths(entries[i].r, draft).map((one, n) => ({ ...one, label: draft.songs[n]?.title ?? `Art of “${releaseTitle(draft)}”` }))),
    ...photo,
    ...(releases[0].folderUrl ? [
      ...releases.map(draft => text(draft.releaseFile, buildStartFeeds(draft).releaseXml, `“${releaseTitle(draft)}” for the apps`)),
      text(startFileNames(releases[0]).artist, artistPageXml(releases, catalog.changedAt), 'Your artist page for the apps')
    ] : []),
    listFile(catalog)
  ];
}

/** `entries` in the order of the releases of `catalog`. Without a website the feeds have no addresses yet, so the ZIP is only a copy to open again. */
export async function makeZip(entries: Entry[], catalog: Catalog): Promise<{ blob: Blob; name: string; files: string[] }> {
  const { Zip, ZipPassThrough } = await import('fflate');
  const files = musicFiles(entries, catalog);
  const parts: Blob[] = [];
  let chunks: BlobPart[] = [];
  let failed: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else chunks.push(new Uint8Array(chunk));
  });
  for (const { path, file } of files) {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    const reader = (await bytesOf(file)).stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      entry.push(value);
    }
    entry.push(new Uint8Array(0), true);
    // The browser can keep a Blob on the disk, so a big catalog does not fill the memory.
    parts.push(new Blob(chunks));
    chunks = [];
  }
  zip.end();
  if (failed) throw failed;
  return { blob: new Blob([...parts, ...chunks], { type: 'application/zip' }), name: zipName(catalog), files: files.map(({ path }) => path) };
}
