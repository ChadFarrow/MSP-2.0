import { describe, expect, it, vi } from 'vitest';
import { createEmptyAlbum } from '../types/feed';
import type { Album } from '../types/feed';
import { albumLinkTo, buildPublisherFeedXml, defaultArtistFields, readArtistFeed, resolvedArtistFields, upsertAlbum, withPublisherLink } from './bucketPublisher';
import { getObjectText } from './bucketUpload';
import type { UploadContext } from './bucketUpload';
import { FEED_UPDATES } from '../data/feedUpdates';

vi.mock('./bucketUpload', async importOriginal => ({ ...(await importOriginal<typeof import('./bucketUpload')>()), getObjectText: vi.fn() }));
import { buildBucketFeedXml } from './bucketFeed';
import { getSaveBlockers } from './feedChecks';
import { parsePublisherRssFeed } from './xmlParser';

const NOW = new Date('2026-12-10T12:00:00Z');
const PUB_URL = 'https://music.example.com/publisher.xml';
const PUB_GUID = '11111111-2222-4333-8444-555555555555';

function album(guid: string, title: string): Album {
  return { ...createEmptyAlbum(), podcastGuid: guid, title, author: 'The Band', imageUrl: `https://music.example.com/${title}.png`, language: 'en', link: 'https://band.example.com' };
}
const fields = { title: 'The Band', description: 'A band from somewhere.', imageUrl: 'https://music.example.com/band.png' };

describe('the artist feed in the bucket', () => {
  it('starts empty, and an empty name or image means the album\'s, decided at Publish (the upload fills the art later)', () => {
    const empty = defaultArtistFields(null);
    expect(empty).toEqual({ title: '', description: '', imageUrl: '' });
    const a = album('a-1', 'first');
    expect(resolvedArtistFields({ ...empty, description: ' About. ' }, a)).toEqual({ title: 'The Band', description: 'About.', imageUrl: 'https://music.example.com/first.png' });
    expect(resolvedArtistFields({ title: 'Solo Name', description: '', imageUrl: 'https://x/me.png' }, a)).toMatchObject({ title: 'Solo Name', imageUrl: 'https://x/me.png' });
  });

  it('starts from the artist feed in the bucket when there is one', () => {
    const feed = upsertAlbum(null, album('a-1', 'first'), 'https://m/first.xml', fields, PUB_URL, NOW, PUB_GUID);
    expect(defaultArtistFields(feed)).toEqual(fields);
  });

  it('makes a new artist feed with this album, its own GUID, a self link and no splits', () => {
    const a = album('a-1', 'first');
    const feed = upsertAlbum(null, a, 'https://music.example.com/first.xml', fields, PUB_URL, NOW, PUB_GUID);
    expect(feed.podcastGuid).toBe(PUB_GUID);
    expect(feed.remoteItems).toEqual([{ feedGuid: 'a-1', feedUrl: 'https://music.example.com/first.xml', medium: 'music', title: 'first', image: 'https://music.example.com/first.png' }]);
    const xml = buildPublisherFeedXml(feed);
    expect(xml).toContain(`<atom:link href="${PUB_URL}" rel="self" type="application/rss+xml" />`);
    expect(xml).toContain('<podcast:medium>publisher</podcast:medium>');
    expect(xml).toContain('feedGuid="a-1"');
    expect(xml).not.toContain('<podcast:value');
    // MSP's own parser reads it back the same, so the next album finds it.
    const back = parsePublisherRssFeed(xml);
    expect(back.podcastGuid).toBe(PUB_GUID);
    expect(back.remoteItems.map(r => r.feedGuid)).toEqual(['a-1']);
    expect(back.description).toBe('A band from somewhere.');
  });

  it('adds a second album at the end, and refreshes an album in its place with its role and pin', () => {
    const first = upsertAlbum(null, album('a-1', 'first'), 'https://m/first.xml', fields, PUB_URL, NOW, PUB_GUID);
    const two = upsertAlbum(parsePublisherRssFeed(buildPublisherFeedXml(first)), album('a-2', 'second'), 'https://m/second.xml', fields, PUB_URL, NOW, 'unused');
    expect(two.podcastGuid).toBe(PUB_GUID);
    expect(two.remoteItems.map(r => r.feedGuid)).toEqual(['a-1', 'a-2']);
    const marked = { ...two, remoteItems: two.remoteItems.map(r => (r.feedGuid === 'a-1' ? { ...r, rel: 'artist', pinned: true } : r)) };
    const again = upsertAlbum(marked, album('A-1', 'first renamed'), 'https://m/first-v2.xml', fields, PUB_URL, NOW, 'unused');
    expect(again.remoteItems.map(r => r.feedGuid)).toEqual(['a-1', 'a-2']);
    expect(again.remoteItems[0]).toMatchObject({ feedUrl: 'https://m/first-v2.xml', title: 'first renamed', rel: 'artist', pinned: true });
  });

  it('passes the publisher Save gate with a description, and names the gap without one', () => {
    const feed = upsertAlbum(null, album('a-1', 'first'), 'https://m/first.xml', fields, PUB_URL, NOW, PUB_GUID);
    expect(getSaveBlockers({ feedType: 'publisher', album: createEmptyAlbum(), publisherFeed: feed }, 'publish')).toEqual([]);
    const bare = upsertAlbum(null, album('a-1', 'first'), 'https://m/first.xml', { ...fields, description: ' ' }, PUB_URL, NOW, PUB_GUID);
    expect(getSaveBlockers({ feedType: 'publisher', album: createEmptyAlbum(), publisherFeed: bare }, 'publish').map(i => i.saveLabel)).toContain('Description');
  });
});

describe('the album points back to the artist feed', () => {
  it('sets the link when the album names no publisher, and keeps a stated role for this one', () => {
    const a = album('a-1', 'first');
    expect(albumLinkTo(a, PUB_GUID, PUB_URL)).toBe('none');
    const linked = withPublisherLink(a, PUB_GUID, PUB_URL);
    expect(linked.publisher).toEqual({ feedGuid: PUB_GUID, feedUrl: PUB_URL });
    const withRole = { ...a, publisher: { feedGuid: PUB_GUID.toUpperCase(), feedUrl: 'https://old.example.com/p.xml', rel: 'artist' } };
    expect(albumLinkTo(withRole, PUB_GUID, PUB_URL)).toBe('this');
    expect(withPublisherLink(withRole, PUB_GUID, PUB_URL).publisher).toEqual({ feedGuid: PUB_GUID, feedUrl: PUB_URL, rel: 'artist' });
  });

  it('never replaces another publisher (a label) named first', () => {
    const a = { ...album('a-1', 'first'), publisher: { feedGuid: 'label-guid', feedUrl: 'https://label.example.com/feed.xml' } };
    expect(albumLinkTo(a, PUB_GUID, PUB_URL)).toBe('other');
    expect(withPublisherLink(a, PUB_GUID, PUB_URL)).toBe(a);
  });

  it('treats a publisher named by its address only as a claim, unless it is this artist feed', () => {
    const label = { ...album('a-1', 'first'), publisher: { feedGuid: '', feedUrl: 'https://label.example.com/feed.xml' } };
    expect(albumLinkTo(label, PUB_GUID, PUB_URL)).toBe('other');
    expect(withPublisherLink(label, PUB_GUID, PUB_URL)).toBe(label);
    const ours = { ...album('a-1', 'first'), publisher: { feedGuid: '', feedUrl: PUB_URL } };
    expect(albumLinkTo(ours, PUB_GUID, PUB_URL)).toBe('this');
    expect(withPublisherLink(ours, PUB_GUID, PUB_URL).publisher).toEqual({ feedGuid: PUB_GUID, feedUrl: PUB_URL });
  });

  it('repairs a link to this bucket\'s publisher.xml with a GUID no feed has (a failed or raced first Publish)', () => {
    // The album was linked to a new GUID, then the publisher.xml write failed, or another tab wrote it first.
    const stale = { ...album('a-1', 'first'), publisher: { feedGuid: 'stale-guid', feedUrl: PUB_URL, rel: 'artist' } };
    expect(albumLinkTo(stale, PUB_GUID, PUB_URL)).toBe('this');
    expect(withPublisherLink(stale, PUB_GUID, PUB_URL).publisher).toEqual({ feedGuid: PUB_GUID, feedUrl: PUB_URL, rel: 'artist' });
    // Another address with another GUID is still another publisher.
    const label = { ...album('a-1', 'first'), publisher: { feedGuid: 'stale-guid', feedUrl: 'https://label.example.com/feed.xml' } };
    expect(albumLinkTo(label, PUB_GUID, PUB_URL)).toBe('other');
  });

  it('writes the link back into the album feed as podcast:publisher with a publisher remoteItem', () => {
    const xml = buildBucketFeedXml(withPublisherLink(album('a-1', 'first'), PUB_GUID, PUB_URL), 'https://music.example.com/first.xml', NOW);
    expect(xml).toMatch(new RegExp(`<podcast:publisher>\\s*<podcast:remoteItem medium="publisher" feedGuid="${PUB_GUID}" feedUrl="${PUB_URL.replace(/[.]/g, '\\.')}"\\s*/>\\s*</podcast:publisher>`));
  });
});

describe('reading publisher.xml from the bucket', () => {
  const ctx = {} as UploadContext;
  const read = vi.mocked(getObjectText);

  it('is "none" when the bucket has no publisher.xml', async () => {
    read.mockResolvedValueOnce(null);
    expect(await readArtistFeed(ctx)).toEqual({ status: 'none' });
    expect(read).toHaveBeenLastCalledWith(ctx, 'publisher.xml');
  });

  it('reads an artist feed with its ETag', async () => {
    const xml = buildPublisherFeedXml(upsertAlbum(null, album('a-1', 'first'), 'https://m/first.xml', fields, PUB_URL, NOW, PUB_GUID));
    read.mockResolvedValueOnce({ text: xml, etag: '"e1"', lastModified: null });
    const found = await readArtistFeed(ctx);
    expect(found.status).toBe('feed');
    if (found.status === 'feed') {
      expect(found.etag).toBe('"e1"');
      expect(found.feed.podcastGuid).toBe(PUB_GUID);
    }
  });

  it('is "other" for an album feed or any other file, so MSP never replaces it', async () => {
    read.mockResolvedValueOnce({ text: buildBucketFeedXml(album('a-1', 'first'), 'https://m/publisher.xml', NOW), etag: null, lastModified: null });
    expect(await readArtistFeed(ctx)).toEqual({ status: 'other' });
    read.mockResolvedValueOnce({ text: '<html>not a feed</html>', etag: null, lastModified: null });
    expect(await readArtistFeed(ctx)).toEqual({ status: 'other' });
  });
});

describe('the feed updates entry for the panel', () => {
  const entry = FEED_UPDATES.find(u => u.target === 'section-bucket-upload');

  it('is a beta album entry that hides once the album names a publisher (the panel adds that link itself)', () => {
    expect(entry).toMatchObject({ kind: 'action', beta: true, feedTypes: ['album'] });
    const a = album('a-1', 'first');
    expect(entry?.applies?.({ ...a, publisher: undefined })).toBe(true);
    expect(entry?.applies?.({ ...a, publisher: { feedGuid: PUB_GUID } })).toBe(false);
    expect(entry?.applies?.({ ...a, publisher: { feedGuid: ' ', feedUrl: PUB_URL } })).toBe(false);
    expect(entry?.applies?.({ ...a, publisher: { feedGuid: ' ' } })).toBe(true);
  });
});
