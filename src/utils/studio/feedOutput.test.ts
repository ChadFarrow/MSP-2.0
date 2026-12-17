import { describe, expect, it } from 'vitest';
import { createEmptyAlbum, createEmptyTrack } from '../../types/feed';
import type { Album } from '../../types/feed';
import { parseRssFeed } from '../xmlParser';
import { buildHostFeedXml, buildPointerFeedXml, feedLastBuildDate, feedPodcastGuid, rewriteAddresses } from './feedOutput';
import { planHostChange } from './moves';
import type { FileHost, Placement } from './fileHosts';
import { feedUrlOf, publicUrl } from './fileHosts';
import { crc32, isSafeZipPath, zipFiles } from './zip';

const BASE = 'https://cdn.example.com/';
const NOW = new Date('2026-12-17T12:00:00Z');

function release(): Album {
  const album = createEmptyAlbum();
  album.title = 'My Album';
  album.author = 'Sara Jade';
  album.podcastGuid = '11111111-2222-3333-4444-555555555555';
  album.link = 'https://cdn.example.com/';
  album.imageUrl = `${BASE}sara-jade/my-album/cover.jpg`;
  album.tracks = [
    { ...createEmptyTrack(1), id: 't1', title: 'First Song', guid: 'track-guid-1', enclosureUrl: `${BASE}sara-jade/my-album/01-first-song.mp3`, enclosureLength: '1234' },
  ];
  return album;
}

describe('buildHostFeedXml', () => {
  it('writes a fresh lastBuildDate and exactly one self link at the hosted address', () => {
    const album = release();
    album.lastBuildDate = 'Mon, 01 Jan 2024 00:00:00 GMT';
    album.unknownChannelElements = {
      'atom:link': [
        { '@_href': 'https://old.example.com/feed.xml', '@_rel': 'self', '@_type': 'application/rss+xml' },
        { '@_href': 'https://pubsubhubbub.appspot.com/', '@_rel': 'hub' },
      ],
    };
    const feedUrl = `${BASE}sara-jade/my-album/my-album.xml`;
    const { xml } = buildHostFeedXml(album, feedUrl, NOW);
    expect(feedLastBuildDate(xml)?.toISOString()).toBe(NOW.toISOString());
    expect(xml.match(/rel="self"/g)).toHaveLength(1);
    expect(xml).toContain(`href="${feedUrl}"`);
    expect(xml).toContain('rel="hub"');
    expect(xml).toContain('xmlns:atom=');
    expect(xml).not.toContain('old.example.com');
    expect(feedPodcastGuid(xml)).toBe(album.podcastGuid);
  });
});

describe('buildPointerFeedXml', () => {
  it('is the whole release with new-feed-url, the old self link and the same GUIDs', () => {
    const album = release();
    const xml = buildPointerFeedXml(album, `${BASE}old/my-album.xml`, `${BASE}new/my-album.xml`, NOW);
    expect(xml).toContain(`<itunes:new-feed-url>${BASE}new/my-album.xml</itunes:new-feed-url>`);
    expect(xml).toContain(`href="${BASE}old/my-album.xml" rel="self"`);
    const parsed = parseRssFeed(xml);
    expect(parsed.podcastGuid).toBe(album.podcastGuid);
    expect(parsed.tracks[0].guid).toBe('track-guid-1');
    // A new-feed-url is written once, also after the pointer is read and written again.
    const again = buildPointerFeedXml(parsed, `${BASE}old/my-album.xml`, `${BASE}new/my-album.xml`, NOW);
    expect(again.match(/itunes:new-feed-url>/g)).toHaveLength(2);
    // A normal write drops it.
    expect(buildHostFeedXml(parsed, `${BASE}new/my-album.xml`, NOW).xml).not.toContain('new-feed-url');
  });
});

describe('rewriteAddresses', () => {
  it('changes only whole addresses that moved', () => {
    const album = release();
    album.tracks[0].transcriptUrl = `${BASE}sara-jade/my-album/01-first-song.mp3.srt`;
    const moved = new Map([
      [`${BASE}sara-jade/my-album/01-first-song.mp3`, `${BASE}music/sara-jade/my-album/01-first-song.mp3`],
      [`${BASE}sara-jade/my-album/cover.jpg`, `${BASE}music/sara-jade/my-album/cover.jpg`],
    ]);
    const next = rewriteAddresses(album, moved);
    expect(next.tracks[0].enclosureUrl).toBe(`${BASE}music/sara-jade/my-album/01-first-song.mp3`);
    expect(next.imageUrl).toBe(`${BASE}music/sara-jade/my-album/cover.jpg`);
    expect(next.tracks[0].transcriptUrl).toBe(album.tracks[0].transcriptUrl);
    expect(next.link).toBe(BASE);
    expect(album.imageUrl).toBe(`${BASE}sara-jade/my-album/cover.jpg`);
  });

  it('never changes an address twice when a new address is also an old one', () => {
    const album = release();
    album.imageUrl = `${BASE}a.jpg`;
    album.bannerArtUrl = `${BASE}b.jpg`;
    const next = rewriteAddresses(album, new Map([[`${BASE}a.jpg`, `${BASE}b.jpg`], [`${BASE}b.jpg`, `${BASE}c.jpg`]]));
    expect(next.imageUrl).toBe(`${BASE}b.jpg`);
    expect(next.bannerArtUrl).toBe(`${BASE}c.jpg`);
  });
});

function hostAndPlacement(): { host: FileHost; placement: Placement } {
  const host: FileHost = { id: 'h1', name: 'My bucket', kind: 's3', publicBaseUrl: BASE, folder: '', layout: 'artist' };
  const placement: Placement = {
    podcastGuid: release().podcastGuid,
    hostId: 'h1',
    title: 'My Album',
    artistFolder: 'sara-jade',
    releaseFolder: 'my-album',
    files: [
      { path: 'sara-jade/my-album/01-first-song.mp3', role: 'audio', trackId: 't1' },
      { path: 'sara-jade/my-album/cover.jpg', role: 'image' },
      { path: 'sara-jade/my-album/my-album.xml', role: 'feed' },
    ],
    album: release(),
  };
  return { host, placement };
}

describe('planHostChange', () => {
  it('plans a folder change: copies, new feed, pointer at the old feed key, old media removed', () => {
    const { host, placement } = hostAndPlacement();
    const plan = planHostChange(host, [placement], { folder: 'music' }, NOW);
    expect(plan.kind).toBe('folder');
    expect(plan.pointersOnHost).toBe(true);
    const r = plan.releases[0];
    expect(r.copies.map(c => `${c.fromKey} → ${c.toKey}`)).toEqual([
      'sara-jade/my-album/01-first-song.mp3 → music/sara-jade/my-album/01-first-song.mp3',
      'sara-jade/my-album/cover.jpg → music/sara-jade/my-album/cover.jpg',
      'sara-jade/my-album/my-album.xml → music/sara-jade/my-album/my-album.xml',
    ]);
    expect(r.oldFeedUrl).toBe(`${BASE}sara-jade/my-album/my-album.xml`);
    expect(r.newFeedUrl).toBe(`${BASE}music/sara-jade/my-album/my-album.xml`);
    expect(r.feedKey).toBe('music/sara-jade/my-album/my-album.xml');
    expect(r.pointerKey).toBe('sara-jade/my-album/my-album.xml');
    expect(r.removeKeys).toEqual(['sara-jade/my-album/01-first-song.mp3', 'sara-jade/my-album/cover.jpg']);
    expect(r.feedXml).toContain(`${BASE}music/sara-jade/my-album/01-first-song.mp3`);
    expect(r.feedXml).not.toContain(`"${BASE}sara-jade/`);
    expect(r.pointerXml).toContain(`<itunes:new-feed-url>${r.newFeedUrl}</itunes:new-feed-url>`);
    expect(r.album?.podcastGuid).toBe(placement.podcastGuid);
    expect(r.album?.tracks[0].guid).toBe('track-guid-1');
  });

  it('plans an address change: no copy, pointers for the artist, the old address kept', () => {
    const { host, placement } = hostAndPlacement();
    const plan = planHostChange(host, [placement], { publicBaseUrl: 'https://music.example.org/' }, NOW);
    expect(plan.kind).toBe('address');
    expect(plan.pointersOnHost).toBe(false);
    expect(plan.host.earlierBaseUrls).toEqual([BASE]);
    const r = plan.releases[0];
    expect(r.copies).toEqual([]);
    expect(r.removeKeys).toEqual([]);
    expect(r.newFeedUrl).toBe('https://music.example.org/sara-jade/my-album/my-album.xml');
    expect(r.feedXml).toContain('https://music.example.org/sara-jade/my-album/cover.jpg');
    expect(feedUrlOf(plan.host, placement)).toBe(r.newFeedUrl);
    expect(publicUrl(host, 'a b.mp3')).toBe(`${BASE}a%20b.mp3`);
  });

  it('marks a release with no copy in this browser', () => {
    const { host, placement } = hostAndPlacement();
    delete placement.album;
    const r = planHostChange(host, [placement], { folder: 'x' }, NOW).releases[0];
    expect(r.album).toBeNull();
    expect(r.feedXml).toBeNull();
    expect(r.pointerXml).toBeNull();
  });
});

describe('zipFiles', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes entries a reader can find, with their bytes and CRC', () => {
    const enc = new TextEncoder();
    const zip = zipFiles([
      { path: 'sara-jade/my-album/my-album.xml', data: enc.encode('<rss/>') },
      { path: 'sara-jade/my-album/cover.jpg', data: new Uint8Array([1, 2, 3]) },
    ]);
    const view = new DataView(zip.buffer);
    const endAt = zip.length - 22;
    expect(view.getUint32(endAt, true)).toBe(0x06054b50);
    expect(view.getUint16(endAt + 10, true)).toBe(2);
    let at = view.getUint32(endAt + 16, true);
    const found: string[] = [];
    for (let i = 0; i < 2; i++) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
      const localAt = view.getUint32(at + 42, true);
      const size = view.getUint32(at + 20, true);
      const dataAt = localAt + 30 + view.getUint16(localAt + 26, true);
      expect(crc32(zip.subarray(dataAt, dataAt + size))).toBe(view.getUint32(at + 16, true));
      found.push(`${name}:${size}`);
      at += 46 + nameLength;
    }
    expect(found).toEqual(['sara-jade/my-album/my-album.xml:6', 'sara-jade/my-album/cover.jpg:3']);
  });

  it('refuses an unsafe or doubled path', () => {
    expect(isSafeZipPath('../x')).toBe(false);
    expect(isSafeZipPath('/x')).toBe(false);
    expect(isSafeZipPath('a//b')).toBe(false);
    expect(() => zipFiles([{ path: 'a', data: new Uint8Array() }, { path: 'a', data: new Uint8Array() }])).toThrow();
  });
});
