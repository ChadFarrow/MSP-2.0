import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; }
  } as Storage;
});

import { emptyFeedCheck, feedReducer } from '../store/feedStore';
import type { FeedState } from '../store/feedStore';
import { createEmptyAlbum, createEmptyTrack } from '../types/feed';
import type { Album } from '../types/feed';
import { planFiles } from './bucketFiles';
import { buildBucketFeedXml, forgetPlacement, podcastIndexNotifyQuery, getPlacement, savePlacement, slugFromSelfLink, uploadActions } from './bucketFeed';
import type { UploadedFile } from './bucketFeed';
import { parseRssFeed } from './xmlParser';

const makeState = (album: Album): FeedState => ({
  feedType: 'album',
  album,
  videoFeed: null,
  publisherFeed: null,
  isDirty: false,
  publisherFeedInstance: 0,
  feedCheck: emptyFeedCheck(),
  knownFeeds: [],
});

const file = (name: string) => ({ file: new File([new Uint8Array(4)], name), path: `Album/${name}` });
const up = (url: string, extra: Partial<UploadedFile> = {}): UploadedFile => ({ url, size: 4, contentType: 'audio/mpeg', ...extra });

describe('uploadActions', () => {
  it('fills the existing tracks in order, adds the rest, sets the album art, and keeps GUIDs', () => {
    const album = createEmptyAlbum();
    album.tracks[0].title = 'Kept Title';
    const guid = album.tracks[0].guid;
    const rows = planFiles([file('02 Second.mp3'), file('01 First.mp3'), file('cover.jpg'), file('02 Second.png')], album.tracks);
    const uploaded = new Map<string, UploadedFile>();
    for (const row of rows) uploaded.set(row.id, up(`https://b.example/a/${row.file.name}`, row.kind === 'image' ? { contentType: 'image/png', width: 3000, height: 3000 } : { durationSeconds: 185 }));

    let state = makeState(album);
    for (const action of uploadActions(state.album, rows, uploaded)) state = feedReducer(state, action);

    expect(state.album.imageUrl).toBe('https://b.example/a/cover.jpg');
    expect(state.album.tracks).toHaveLength(2);
    expect(state.album.tracks[0]).toMatchObject({ title: 'Kept Title', guid, enclosureUrl: 'https://b.example/a/01 First.mp3', enclosureLength: '4', enclosureType: 'audio/mpeg', duration: '00:03:05' });
    expect(state.album.tracks[1]).toMatchObject({ title: 'Second', trackNumber: 2, enclosureUrl: 'https://b.example/a/02 Second.mp3', trackArtUrl: 'https://b.example/a/02 Second.png', trackArtWidth: 3000 });
  });

  it('finds a track by id after a reorder, and adds a new track when the target was deleted', () => {
    const album = createEmptyAlbum();
    album.tracks = [createEmptyTrack(1), createEmptyTrack(2)];
    const [a, b] = album.tracks;
    const rows = planFiles([file('1.mp3'), file('2.mp3')], album.tracks);
    const uploaded = new Map(rows.map(r => [r.id, up(`https://b.example/${r.file.name}`)]));

    // During the upload the artist swapped the tracks and deleted the second one.
    const reordered = { ...album, tracks: [b, a] };
    const deleted = { ...album, tracks: [b] };

    const swapped = uploadActions(reordered, rows, uploaded);
    expect(swapped[0]).toMatchObject({ type: 'UPDATE_TRACK', payload: { index: 1 } });
    expect(swapped[1]).toMatchObject({ type: 'UPDATE_TRACK', payload: { index: 0 } });

    const afterDelete = uploadActions(deleted, rows, uploaded);
    expect(afterDelete.map(x => x.type)).toEqual(['ADD_TRACK', 'UPDATE_TRACK']);
  });

  it('skips art for a song that was not uploaded, and files that failed', () => {
    const album = createEmptyAlbum();
    const rows = planFiles([file('1 Song.mp3'), file('1 Song.png')], album.tracks);
    const onlyArt = new Map([[rows[1].id, up('https://b.example/1.png')]]);
    expect(uploadActions(album, rows, onlyArt)).toEqual([]);
  });
});

describe('buildBucketFeedXml', () => {
  it('refreshes lastBuildDate and writes the self link', () => {
    const album = createEmptyAlbum();
    album.lastBuildDate = 'Mon, 01 Jan 2024 00:00:00 GMT';
    const now = new Date(Date.UTC(2026, 11, 10, 12, 0, 0));
    const xml = buildBucketFeedXml(album, 'https://pub-x.r2.dev/my-album.xml', now);
    expect(xml).toContain('<lastBuildDate>Thu, 10 Dec 2026 12:00:00 GMT</lastBuildDate>');
    expect(xml).toContain('<atom:link href="https://pub-x.r2.dev/my-album.xml" rel="self"');
  });
});

describe('slugFromSelfLink', () => {
  it('reads the folder from a self link into this bucket only', () => {
    const album = parseRssFeed(buildBucketFeedXml(createEmptyAlbum(), 'https://pub-x.r2.dev/my-album.xml'));
    expect(slugFromSelfLink(album, 'https://pub-x.r2.dev/')).toBe('my-album');
    expect(slugFromSelfLink(album, 'https://other.example/')).toBeNull();
    expect(slugFromSelfLink(createEmptyAlbum(), 'https://pub-x.r2.dev/')).toBeNull();
  });
});

describe('placements', () => {
  it('saves, reads and forgets a placement per feed GUID', () => {
    const placement = { slug: 'my-album', endpoint: 'https://a.r2.cloudflarestorage.com', bucket: 'b', feedUrl: 'https://pub-x.r2.dev/my-album.xml', etag: '"e"', publishedAt: '2026-12-10T00:00:00Z' };
    savePlacement('guid-1', placement);
    expect(getPlacement('guid-1')).toEqual(placement);
    expect(getPlacement('guid-2')).toBeNull();
    forgetPlacement('guid-1');
    expect(getPlacement('guid-1')).toBeNull();
  });

  it('survives damaged storage', () => {
    localStorage.setItem('msp-bucket-placements', '{not json');
    expect(getPlacement('guid-1')).toBeNull();
  });
});

describe('podcastIndexNotifyQuery', () => {
  it('always carries the medium, url and guid', () => {
    const query = new URLSearchParams(podcastIndexNotifyQuery('https://music.example.com/my-album.xml', { podcastGuid: 'g-1', medium: 'music' }));
    expect(query.get('medium')).toBe('music');
    expect(query.get('url')).toBe('https://music.example.com/my-album.xml');
    expect(query.get('guid')).toBe('g-1');
    const fallback = new URLSearchParams(podcastIndexNotifyQuery('https://x/f.xml', { podcastGuid: 'g', medium: '' as 'music' }));
    expect(fallback.get('medium')).toBe('music');
  });
});
