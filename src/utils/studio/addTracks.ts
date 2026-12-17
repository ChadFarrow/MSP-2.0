// "Add tracks" for a release on a file host (docs/studio-parity.md): which
// dropped file is which track, and the short name each file gets.
//
// Pure: the section passes plain file facts in and dispatches what comes out.
import {
  audioFileName,
  coverFileName,
  extensionFor,
  isAudioFile,
  isImageFile,
  joinPath,
  naturalCompare,
  replacedFilePath,
  uniqueName,
} from './layout';

export interface FileFacts {
  name: string;
  type: string;
  size: number;
}

export interface TrackFacts {
  id: string;
  title: string;
}

/** A file this release already has on the host. */
export interface PlacedFileFacts {
  path: string;
  role: 'feed' | 'audio' | 'image';
  trackId?: string;
}

export type PlannedFile =
  | {
      fileIndex: number;
      role: 'audio';
      /** An existing track, or null for a new track at the end. */
      trackId: string | null;
      /** The title a new track gets, from the file name. */
      title: string;
      /** 1-based place in the release. */
      position: number;
      /** Path relative to the host's folder. */
      path: string;
      /** True when the file takes the place of one that is on the host already. */
      replaces: boolean;
    }
  | { fileIndex: number; role: 'cover'; path: string; replaces: boolean }
  | { fileIndex: number; role: 'skip'; reason: string };

const COVER_NAMES = ['cover', 'folder', 'front', 'artwork', 'album', 'art'];

/** Files a computer leaves in a folder that are never music. */
export function isJunkFile(file: FileFacts): boolean {
  const lower = file.name.toLowerCase();
  return file.size === 0 || lower === '.ds_store' || lower === 'thumbs.db' || lower === 'desktop.ini' || lower.startsWith('._');
}

/** "03 - First Song.wav" → "First Song". */
export function titleFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const title = stem.replace(/^\s*\d{1,3}\s*[-_.)\s]\s*/, '').replace(/[_]+/g, ' ').trim();
  return title || stem;
}

/**
 * Plan the files dropped on a release.
 *
 * Songs are taken in name order ("2" before "10"). Song i becomes track i; the
 * songs after the last track become new tracks. The cover is the image whose
 * name says so (cover, folder, front, …), else the first image; other images
 * are skipped. A track that has a file on the host already keeps that file's
 * name when the extension is the same, and its folder in any case.
 */
export function planAddedFiles(
  files: FileFacts[],
  tracks: TrackFacts[],
  releaseFolder: string,
  placed: PlacedFileFacts[] = [],
  /** Files whose track is known already (a copy from the old address): file index → track id. */
  fixedTracks?: Map<number, string>
): PlannedFile[] {
  const plan: PlannedFile[] = [];
  const audio: number[] = [];
  const images: number[] = [];
  files.forEach((file, index) => {
    if (isJunkFile(file)) plan.push({ fileIndex: index, role: 'skip', reason: 'Not a music file' });
    else if (isAudioFile(file.name, file.type)) audio.push(index);
    else if (isImageFile(file.name, file.type)) images.push(index);
    else plan.push({ fileIndex: index, role: 'skip', reason: 'Not an audio file or an image' });
  });

  const taken = new Set(placed.map(file => file.path));
  audio.sort((a, b) => naturalCompare(files[a].name, files[b].name));
  audio.forEach((fileIndex, i) => {
    const file = files[fileIndex];
    const fixed = fixedTracks?.get(fileIndex);
    const trackIndex = fixed !== undefined ? tracks.findIndex(t => t.id === fixed) : i;
    const track = tracks[trackIndex] ?? null;
    const position = (trackIndex >= 0 ? trackIndex : i) + 1;
    const title = track?.title.trim() || titleFromFileName(file.name);
    const extension = extensionFor(file.name, file.type);
    const short = audioFileName(position, title, extension);
    const before = track ? placed.find(p => p.role === 'audio' && p.trackId === track.id) : undefined;
    let path: string;
    if (before) {
      taken.delete(before.path);
      path = before.path.endsWith(`.${extension}`) ? before.path : replacedFilePath(before.path, short);
    } else {
      path = joinPath(releaseFolder, short);
    }
    path = uniqueName(path, taken);
    taken.add(path);
    plan.push({ fileIndex, role: 'audio', trackId: track?.id ?? null, title, position, path, replaces: !!before });
  });

  if (images.length > 0) {
    const byName = images.find(index => {
      const stem = files[index].name.toLowerCase().replace(/\.[^.]+$/, '');
      return COVER_NAMES.some(name => stem === name || stem.startsWith(`${name}-`) || stem.startsWith(`${name}_`) || stem.startsWith(`${name} `));
    });
    const coverIndex = byName ?? images[0];
    const before = placed.find(p => p.role === 'image');
    const short = coverFileName(extensionFor(files[coverIndex].name, files[coverIndex].type));
    let path: string;
    if (before) {
      taken.delete(before.path);
      path = replacedFilePath(before.path, short);
    } else {
      path = joinPath(releaseFolder, short);
    }
    path = uniqueName(path, taken);
    taken.add(path);
    plan.push({ fileIndex: coverIndex, role: 'cover', path, replaces: !!before });
    for (const index of images) {
      if (index !== coverIndex) plan.push({ fileIndex: index, role: 'skip', reason: 'Only one cover per release' });
    }
  }

  return plan.sort((a, b) => a.fileIndex - b.fileIndex);
}
