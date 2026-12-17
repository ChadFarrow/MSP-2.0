// "Studio's way" (docs/studio-parity.md): where a release's files sit on a
// file host, and what they are called.
//
// The layout follows Music Index Studio's rc.41 behaviour, rebuilt in MSP's
// own code: a new host starts with "a folder for each artist", so a release
// lives at <artist>/<release>/ and its feed file is <artist>/<release>/<release>.xml.
// Files get short, readable names: 01-first-song.mp3, cover.jpg. There is no
// content hash in a name, so a replaced file keeps its name and its place.
//
// Pure and node-safe.

/** How a host arranges its releases. */
export type FolderLayout = 'artist' | 'release';

export const LAYOUT_LABELS: Record<FolderLayout, string> = {
  artist: 'A folder for each artist',
  release: 'A folder for each release',
};

/** The longest folder or file stem MSP makes. Long enough for a real title, short enough for any host. */
const NAME_LIMIT = 60;

/**
 * A folder or file stem from a title: lower case, ASCII letters and digits,
 * words joined by "-". Accents are kept as their base letter ("Café" → "cafe").
 * Never empty: a title with no usable letter gives the fallback.
 */
export function folderName(text: string | undefined, fallback = 'untitled'): string {
  const name = (text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NAME_LIMIT)
    .replace(/-+$/g, '');
  return name || fallback;
}

const AUDIO_TYPES: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
};

const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const KNOWN_EXTENSIONS = new Set([...Object.values(AUDIO_TYPES), ...Object.values(IMAGE_TYPES)]);

/**
 * The extension MSP writes for a file: from its own name when it is a known
 * audio or image extension ("jpeg" becomes "jpg"), else from its type.
 */
export function extensionFor(fileName: string, mimeType?: string): string {
  const fromName = fileName.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1];
  const normal = fromName === 'jpeg' ? 'jpg' : fromName;
  if (normal && KNOWN_EXTENSIONS.has(normal)) return normal;
  const type = (mimeType ?? '').toLowerCase().split(';')[0].trim();
  return AUDIO_TYPES[type] ?? IMAGE_TYPES[type] ?? normal ?? 'bin';
}

export function isAudioFile(fileName: string, mimeType?: string): boolean {
  if ((mimeType ?? '').toLowerCase().startsWith('audio/')) return true;
  return Object.values(AUDIO_TYPES).includes(extensionFor(fileName, ''));
}

export function isImageFile(fileName: string, mimeType?: string): boolean {
  if ((mimeType ?? '').toLowerCase().startsWith('image/')) return true;
  return Object.values(IMAGE_TYPES).includes(extensionFor(fileName, ''));
}

/** The type to send with a file MSP names: from the extension it chose. */
export function mimeTypeFor(extension: string): string {
  const audio = Object.entries(AUDIO_TYPES).find(([, ext]) => ext === extension);
  if (audio) return extension === 'mp3' ? 'audio/mpeg' : audio[0];
  const image = Object.entries(IMAGE_TYPES).find(([, ext]) => ext === extension);
  return image ? image[0] : 'application/octet-stream';
}

/** "01-first-song.mp3": the track's place, two digits at least, then its title. */
export function audioFileName(position: number, title: string, extension: string): string {
  const number = String(Math.max(1, Math.floor(position))).padStart(2, '0');
  return `${number}-${folderName(title, 'track')}.${extension}`;
}

/** "cover.jpg". */
export function coverFileName(extension: string): string {
  return `cover.${extension}`;
}

/** The folder of a release, relative to the host's own folder. */
export function releaseFolderPath(layout: FolderLayout, artistFolder: string, releaseFolder: string): string {
  return layout === 'artist' ? `${artistFolder}/${releaseFolder}` : releaseFolder;
}

/** The feed file of a release: inside its folder, named after the folder. */
export function feedFilePath(layout: FolderLayout, artistFolder: string, releaseFolder: string): string {
  return `${releaseFolderPath(layout, artistFolder, releaseFolder)}/${releaseFolder}.xml`;
}

/** The directory part of a path ("a/b/c.mp3" → "a/b"; "c.mp3" → ""). */
export function dirOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? '' : path.slice(0, cut);
}

export function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join('/');
}

/**
 * Where a replacement file goes: in the folder of the file it replaces, so a
 * release never ends up split over two folders.
 */
export function replacedFilePath(oldPath: string, newName: string): string {
  return joinPath(dirOf(oldPath), newName);
}

/** The name itself when it is free, else "name-2.ext", "name-3.ext", … */
export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export type FoundLayout = FolderLayout | 'flat' | 'mixed' | 'none';

/**
 * The layout of feed files that are on a host already, from their paths
 * (relative to the host's folder). "flat" is a feed in the host's top folder;
 * a path that fits no rule counts as "mixed".
 */
export function detectLayout(feedPaths: string[]): { layout: FoundLayout; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  for (const path of feedPaths) {
    const parts = path.split('/').filter(Boolean);
    const file = parts[parts.length - 1] ?? '';
    let kind: string;
    if (parts.length === 3 && file === `${parts[1]}.xml`) kind = 'artist';
    else if (parts.length === 2 && file === `${parts[0]}.xml`) kind = 'release';
    else if (parts.length === 1) kind = 'flat';
    else kind = 'other';
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  const kinds = Object.keys(counts);
  if (kinds.length === 0) return { layout: 'none', counts };
  if (kinds.length > 1 || kinds[0] === 'other') return { layout: 'mixed', counts };
  return { layout: kinds[0] as FoundLayout, counts };
}

/** Sort that puts "2" before "10", as a person reads a folder. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}
