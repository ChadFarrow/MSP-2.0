import { createEmptyAlbum, createEmptyPublisherFeed, type Album, type PublisherFeed } from '../types/feed';

/** What the editor fills in by itself, with a new value each time. */
const NOT_TYPED: readonly string[] = ['id', 'guid', 'podcastGuid', 'pubDate', 'lastBuildDate', 'generator'];

/** True when a value holds something that an empty feed does not. Work that was only deleted does not count. */
function adds(value: unknown, empty: unknown): boolean {
  if (value === null || value === undefined || value === '' || value === false) return false;
  if (typeof value !== 'object') return value !== empty;
  const base = (typeof empty === 'object' && empty !== null ? empty : {}) as Record<string, unknown>;
  return Object.entries(value).some(([key, part]) => !NOT_TYPED.includes(key) && adds(part, base[key]));
}

/** Do the editor's stored album or publisher feed hold anything that a person would miss? */
export function hasEditorWork(album: Album | null, publisher: PublisherFeed | null): boolean {
  return adds(album, createEmptyAlbum()) || adds(publisher, createEmptyPublisherFeed());
}
