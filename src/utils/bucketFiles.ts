// The files an artist drops on the bucket upload panel: which ones MSP uses,
// the order they become tracks in, and the name each gets in the bucket.
//
// Track order (Chad, 2026-12-10): the files' own order in the folder, by name.
// Browsers hand folder files over in no fixed order, so MSP sorts them itself,
// by a natural sort ("2 song" before "10 song"). The artist fixes the order
// afterwards with the track list's own controls; there is no smarter matcher.
//
// File names in the bucket carry a content code (8 hex characters of the
// file's SHA-256), so a changed master always gets a new address and no cache
// or app can serve the old audio from the old one. An unchanged file keeps its
// name on every upload, so uploading it again is a no-op.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { getAudioMimeType, isKnownAudioFormat } from './audioUtils';
import { mimeFromUrl } from './imageMetadata';

export type BucketFileKind = 'audio' | 'image' | 'other';

/** Files a folder carries that nobody means to publish. Left out without a word. */
const JUNK_NAMES = /^(\.|thumbs\.db$|desktop\.ini$|__macosx$)/i;

export function isJunkFile(path: string): boolean {
  return path.split('/').some(part => JUNK_NAMES.test(part));
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function fileKind(name: string): BucketFileKind {
  if (isKnownAudioFormat(name)) return 'audio';
  // SVG is left out on purpose: podcast apps do not show it as cover art, and
  // an SVG served from the artist's bucket can carry script.
  const image = mimeFromUrl(name);
  if (image && image !== 'image/svg+xml') return 'image';
  return 'other';
}

/** The Content-Type MSP stores with a file, from its extension (browsers often leave File.type empty). */
export function mimeForFile(name: string): string {
  return fileKind(name) === 'audio' ? getAudioMimeType(name) : mimeFromUrl(name) || 'application/octet-stream';
}

/**
 * A name that is safe in any URL and on any host: accents dropped, lower case,
 * every run of other characters turned into one "-", at most 60 characters.
 * Returns '' when nothing is left (for example a name in a non-Latin script).
 */
export function safeStem(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

function stemOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Folder names an album may not take: its feed would be `<slug>.xml` at the bucket root, and
 * `publisher.xml` there is the artist feed (PUBLISHER_FEED_KEY in bucketPublisher.ts; a test
 * pins the two together). An album titled "Publisher" would otherwise take that file first.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(['publisher']);

/** The album's folder name in the bucket, from its title. */
export function albumSlug(title: string): string {
  const slug = safeStem(title) || 'album';
  return RESERVED_SLUGS.has(slug) ? `${slug}-album` : slug;
}

/** True for a folder name MSP would write itself: what safeStem() makes, and not a reserved name. */
export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug) && !RESERVED_SLUGS.has(slug);
}

/** "Café Song (Final).MP3" + its SHA-256 → "cafe-song-final.4be2a91c.mp3". */
export function contentCodedName(name: string, sha256Hex: string, fallbackStem: string): string {
  const stem = safeStem(stemOf(name.split('/').pop() ?? name)) || fallbackStem;
  const ext = fileExtension(name);
  return `${stem}.${sha256Hex.slice(0, 8)}${ext ? `.${ext}` : ''}`;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Natural order: "2 x" before "10 x", letter case ignored. */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

/**
 * A track title from a file name: the extension and a leading track number
 * ("01 ", "1. ", "01 - ", "Track 03_") go; underscores become spaces.
 */
export function titleFromFileName(name: string): string {
  const base = stemOf(name.split('/').pop() ?? name).replace(/_/g, ' ');
  const stripped = base.replace(/^\s*(?:track\s*)?\d{1,3}\s*(?:[-.)_:]\s*|\s+)/i, '').trim();
  return (stripped || base).replace(/\s+/g, ' ').trim();
}

const COVER_NAME = /^(cover|folder|front|album|artwork|albumart|album-art)\b/i;

export interface PickedFile {
  file: File;
  /** The path inside the picked folder ("My Album/01 Intro.mp3"), or the bare name. */
  path: string;
}

/** Where one file goes. Audio: a track (by id), a new track, or nowhere. Image: the album art, a track's art (by audio row id), or nowhere. */
export type RowTarget =
  | { type: 'track'; trackId: string }
  | { type: 'new-track' }
  | { type: 'album-art' }
  | { type: 'track-art'; audioRowId: string }
  | { type: 'skip' };

export interface FileRow {
  id: string;
  file: File;
  path: string;
  kind: BucketFileKind;
  target: RowTarget;
}

export interface TrackRef {
  id: string;
}

/**
 * The first proposal for a set of picked files: audio in natural name order
 * onto the album's tracks in their order (extra files become new tracks), the
 * image named like a cover as the album art (else the first image), an image
 * named like a song as that song's art. Everything else is listed, unused.
 */
export function planFiles(picked: PickedFile[], tracks: TrackRef[]): FileRow[] {
  const kept = picked.filter(p => !isJunkFile(p.path) && p.file.size > 0);
  kept.sort((a, b) => naturalCompare(a.path, b.path));

  let audioIndex = 0;
  const rows: FileRow[] = kept.map((p, index) => {
    const kind = fileKind(p.file.name);
    const id = `row-${index}`;
    if (kind === 'audio') {
      const track = tracks[audioIndex++];
      return { id, file: p.file, path: p.path, kind, target: track ? { type: 'track', trackId: track.id } : { type: 'new-track' } };
    }
    return { id, file: p.file, path: p.path, kind, target: { type: 'skip' } };
  });

  const images = rows.filter(r => r.kind === 'image');
  const audioByStem = new Map(
    rows.filter(r => r.kind === 'audio').map(r => [safeStem(stemOf(r.file.name)), r.id] as const)
  );
  const cover = images.find(r => COVER_NAME.test(stemOf(r.file.name))) ?? images.find(r => !audioByStem.has(safeStem(stemOf(r.file.name))));
  for (const image of images) {
    if (image === cover) {
      image.target = { type: 'album-art' };
      continue;
    }
    const audioRowId = audioByStem.get(safeStem(stemOf(image.file.name)));
    if (audioRowId) image.target = { type: 'track-art', audioRowId };
  }
  return rows;
}

/** The options a row's select offers, as [value, target] pairs; value strings are stable for a <select>. */
export function targetValue(target: RowTarget): string {
  switch (target.type) {
    case 'track': return `track:${target.trackId}`;
    case 'track-art': return `art:${target.audioRowId}`;
    default: return target.type;
  }
}

export function parseTargetValue(value: string): RowTarget {
  if (value.startsWith('track:')) return { type: 'track', trackId: value.slice(6) };
  if (value.startsWith('art:')) return { type: 'track-art', audioRowId: value.slice(4) };
  if (value === 'new-track' || value === 'album-art') return { type: value };
  return { type: 'skip' };
}

/**
 * Point a row somewhere else. Two audio rows never share one track, and only
 * one image is the album art: the row that held the place before is moved off
 * it (audio to a new track, an image to "not used").
 */
export function retarget(rows: FileRow[], rowId: string, target: RowTarget): FileRow[] {
  return rows.map(row => {
    if (row.id === rowId) return { ...row, target };
    if (target.type === 'track' && row.target.type === 'track' && row.target.trackId === target.trackId) {
      return { ...row, target: { type: 'new-track' } };
    }
    if (target.type === 'album-art' && row.target.type === 'album-art') {
      return { ...row, target: { type: 'skip' } };
    }
    // An image that was the art of a song that is no longer used keeps its
    // target: the apply step skips art for a skipped song.
    return row;
  });
}

/** SHA-256 of a file, read in chunks so a large WAV never sits in memory whole. */
export async function sha256OfBlob(blob: Blob, onProgress?: (bytesDone: number) => void): Promise<string> {
  const hash = sha256.create();
  const reader = blob.stream().getReader();
  let done = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    hash.update(chunk.value);
    done += chunk.value.byteLength;
    onProgress?.(done);
  }
  return bytesToHex(hash.digest());
}
