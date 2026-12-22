// "Drop your songs" (/drop): the folder that the artist uploads, as one ZIP. The songs are copied as they are.
import { MUSIC_FOLDER, mediaPaths, type DropRelease } from './dropRelease';
import { buildStartFeeds, startFileNames, type StartDraft } from './startFeeds';

/** A plain ZIP cannot be bigger than 4 GB. */
export const MAX_ZIP_BYTES = 3_900_000_000;

export async function makeZip(r: DropRelease, draft: StartDraft): Promise<{ blob: Blob; name: string; files: string[] }> {
  const { Zip, ZipPassThrough } = await import('fflate');
  const feeds = buildStartFeeds(draft);
  const names = startFileNames(draft);
  const files = [
    ...mediaPaths(r, draft),
    { path: `${MUSIC_FOLDER}/${names.release}`, file: new Blob([feeds.releaseXml]) },
    { path: `${MUSIC_FOLDER}/${names.artist}`, file: new Blob([feeds.artistXml]) }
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
  return { blob: new Blob([...parts, ...chunks], { type: 'application/zip' }), name: names.release.replace(/\.xml$/, '.zip'), files: files.map(({ path }) => path) };
}
