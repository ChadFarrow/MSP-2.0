// "Add your songs" (/add): all the music of the artist in one ZIP, to upload and to open again. The songs are copied as they are.
import { artistPageXml, CATALOG_FILE, zipName, type Catalog, type Entry } from './dropCatalog';
import { MUSIC_FOLDER, mediaPaths } from './dropRelease';
import { buildStartFeeds, startFileNames } from './startFeeds';

/** A plain ZIP cannot be bigger than 4 GB. */
export const MAX_ZIP_BYTES = 3_900_000_000;

/** `entries` in the order of the releases of `catalog`. Without a website the feeds have no addresses yet, so the ZIP is only a copy to open again. */
export async function makeZip(entries: Entry[], catalog: Catalog): Promise<{ blob: Blob; name: string; files: string[] }> {
  const { Zip, ZipPassThrough } = await import('fflate');
  const { releases } = catalog;
  const text = (name: string, words: string) => ({ path: `${MUSIC_FOLDER}/${name}`, file: new Blob([words]) });
  const files = [
    ...releases.flatMap((draft, i) => mediaPaths(entries[i].r, draft)),
    ...(releases[0].folderUrl ? [
      ...releases.map(draft => text(draft.releaseFile, buildStartFeeds(draft).releaseXml)),
      text(startFileNames(releases[0]).artist, artistPageXml(releases, catalog.changedAt))
    ] : []),
    text(CATALOG_FILE, JSON.stringify(catalog))
  ];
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
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      entry.push(value);
    }
    entry.push(new Uint8Array(0), true);
    // The browser can keep a Blob on the disk, so an album of FLAC files does not fill the memory.
    parts.push(new Blob(chunks));
    chunks = [];
  }
  zip.end();
  if (failed) throw failed;
  return { blob: new Blob([...parts, ...chunks], { type: 'application/zip' }), name: zipName(catalog), files: files.map(({ path }) => path) };
}
