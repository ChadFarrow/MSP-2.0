import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';
import { isPublisherFeed, parsePublisherRssFeed, parseRssFeed } from './xmlParser';
import { albumStorage, STORAGE_KEYS } from './storage';
import { lookupLinkedFeed } from './personFeedLookup';
import { inspectFeedXml } from './feedInspect';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyTrack } from '../types/feed';

// Person feeds: podcast-namespace discussion #800 (feedGuid/feedUrl on
// <podcast:person>, medium "person") and the musicindex hybrid model that a
// credit may point to a publisher feed. Not adopted; see
// docs/superpowers/specs/2026-12-12-person-feeds-design.md.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PERSON_GUID = '11111111-2222-5333-8444-555555555555';
const OTHER_GUID = '66666666-7777-5888-9999-000000000000';
const BAND_GUID = 'aaaaaaaa-bbbb-5ccc-8ddd-eeeeeeeeeeee';

const albumXml = (channelPeople: string, itemPeople: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Test Album</title>
    <description>d</description>
    <podcast:guid>album-guid</podcast:guid>
    <podcast:medium>music</podcast:medium>
    ${channelPeople}
    <item>
      <title>Track 1</title>
      <guid>track-1</guid>
      <enclosure url="https://example.com/1.mp3" length="1" type="audio/mpeg"/>
      ${itemPeople}
    </item>
  </channel>
</rss>`;

describe('feedGuid and feedUrl on a credit', () => {
  it('survive an import and a save, on the channel and on the item', () => {
    const credit = `<podcast:person group="music" role="guitarist" feedGuid="${PERSON_GUID}" feedUrl="https://ana.example/person.xml">Ana Guitar</podcast:person>`;
    const album = parseRssFeed(albumXml(credit, credit));
    expect(album.persons[0]).toMatchObject({ name: 'Ana Guitar', feedGuid: PERSON_GUID, feedUrl: 'https://ana.example/person.xml' });

    const xml = generateRssFeed(album);
    expect(xml).toContain(`feedGuid="${PERSON_GUID}" feedUrl="https://ana.example/person.xml" group="music" role="guitarist">Ana Guitar</podcast:person>`);
    // Same as the channel credit: MSP writes the item list only on override,
    // which person.md treats as the channel list repeated.
    expect(parseRssFeed(xml).persons[0].feedGuid).toBe(PERSON_GUID);
  });

  it('keeps an item credit that differs from the channel only by its person feed', () => {
    const channel = '<podcast:person group="music" role="guitarist">Ana Guitar</podcast:person>';
    const item = `<podcast:person group="music" role="guitarist" feedGuid="${PERSON_GUID}">Ana Guitar</podcast:person>`;
    const album = parseRssFeed(albumXml(channel, item));
    expect(album.tracks[0].overridePersons).toBe(true);

    const xml = generateRssFeed(album);
    const itemXml = xml.slice(xml.indexOf('<item>'));
    expect(itemXml).toContain(`feedGuid="${PERSON_GUID}"`);
  });

  it('does not merge two same-name credits that point to different feeds', () => {
    const people = [
      `<podcast:person group="visuals" role="cover art designer" feedGuid="${PERSON_GUID}">John Fletcher</podcast:person>`,
      `<podcast:person group="music" role="musician" feedGuid="${OTHER_GUID}">John Fletcher</podcast:person>`,
    ].join('\n');
    const album = parseRssFeed(albumXml(people, ''));
    expect(album.persons.map(p => p.feedGuid)).toEqual([PERSON_GUID, OTHER_GUID]);
  });

  it('writes neither attribute when the credit has none', () => {
    const album = createEmptyAlbum();
    album.title = 't';
    album.persons = [{ name: 'Max Master', roles: [{ group: 'audio post-production', role: 'mastering engineer' }] }];
    const xml = generateRssFeed(album);
    expect(xml).toContain('<podcast:person group="audio post-production" role="mastering engineer">Max Master</podcast:person>');
    expect(xml).not.toContain('feedGuid=""');
    expect(xml).not.toContain('feedUrl=');
  });

  it('escapes the values', () => {
    const album = createEmptyAlbum();
    album.persons = [{ name: 'A', feedGuid: ' g"1 ', feedUrl: 'https://x.example/p.xml?a=1&b=2', roles: [{ group: 'music', role: 'band' }] }];
    const xml = generateRssFeed(album);
    expect(xml).toContain('feedGuid="g&quot;1" feedUrl="https://x.example/p.xml?a=1&amp;b=2"');
  });

  it('a stored credit with a non-text feedGuid loads without it', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
      setItem: (k: string, v: string) => { data.set(k, String(v)); },
      removeItem: (k: string) => { data.delete(k); },
    });
    const album = { ...createEmptyAlbum(), tracks: [createEmptyTrack(1)] };
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify({
      ...album,
      persons: [{ name: 'A', feedGuid: 42, feedUrl: { x: 1 }, roles: [{ group: 'music', role: 'band' }] }],
    }));
    const loaded = albumStorage.load()!;
    expect(loaded.persons[0].feedGuid).toBeUndefined();
    expect(loaded.persons[0].feedUrl).toBeUndefined();
    expect(() => generateRssFeed(loaded)).not.toThrow();
  });
});

describe('a band publisher feed that names its members', () => {
  it('keeps each member credit with its person feed', () => {
    const feed = createEmptyPublisherFeed();
    feed.title = 'The Band';
    feed.persons = [{ name: 'Ana Guitar', feedGuid: PERSON_GUID, roles: [{ group: 'music', role: 'band member' }] }];
    feed.remoteItems = [{ feedGuid: 'album-guid', medium: 'music', rel: 'artist' }];

    const xml = generatePublisherRssFeed(feed);
    expect(xml).toContain('<podcast:medium>publisher</podcast:medium>');
    expect(xml).toContain(`<podcast:person feedGuid="${PERSON_GUID}" group="music" role="band member">Ana Guitar</podcast:person>`);

    const back = parsePublisherRssFeed(xml);
    expect(back.medium).toBe('publisher');
    expect(back.persons[0].feedGuid).toBe(PERSON_GUID);
  });

  it('a credit may point to a band publisher feed (beyond #800)', () => {
    const credit = `<podcast:person group="music" role="band" feedGuid="${BAND_GUID}" feedUrl="https://band.example/publisher.xml">The Band</podcast:person>`;
    const xml = generateRssFeed(parseRssFeed(albumXml(credit, '')));
    expect(xml).toContain(`feedGuid="${BAND_GUID}" feedUrl="https://band.example/publisher.xml"`);
  });
});

// A trimmed copy of David Marzal's test person feed from #800
// (https://marzal.gitlab.io/mundolibre/DavidMarzal.xml, fetched 2026-12-12),
// plus a music credit with role and group as the hybrid draft proposes.
const MARZAL = `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <channel>
        <title>David Marzal</title>
        <link>https://gitlab.com/users/Marzal/contributed</link>
        <description>Activista en el Software y Cultura Libre.</description>
        <language>es-ES</language>
        <atom:link href="https://marzal.gitlab.io/mundolibre/DavidMarzal.xml" rel="self" type="application/rss+xml"/>
        <atom:link href="https://masto.es/@DavidMarzalC" rel="me"/>
        <podcast:person group="Administration" role="Content Manager" href="https://masto.es/@DavidMarzalC">David Marzal</podcast:person>
        <podcast:guid>c3837615-6274-5ae4-a041-ce67e3ba5405</podcast:guid>
        <podcast:medium>person</podcast:medium>
        <podcast:remoteItem medium="podcast" feedGuid="a9a56b87-575a-5f6f-9636-cdf7b73e6230" feedUrl="https://kdeexpress.gitlab.io/feed" title="KDE Express"/>
        <podcast:remoteItem medium="podcast" feedGuid="592b6789-5698-56c4-bb1c-3404136951df" itemGuid="https://www.ivoox.com/183053626" title="PS1C+ 7x07"/>
        <podcast:remoteItem medium="music" feedGuid="album-guid" role="guitarist" group="music"/>
        <podcast:remoteItem medium="publisher" rel="member" feedGuid="${BAND_GUID}"/>
    </channel>
</rss>`;

describe('a person feed (medium person)', () => {
  it('opens in the publisher editor and keeps medium person on save', () => {
    expect(isPublisherFeed(MARZAL)).toBe(true);
    const feed = parsePublisherRssFeed(MARZAL);
    expect(feed.medium).toBe('person');

    const xml = generatePublisherRssFeed(feed);
    expect(xml).toContain('<podcast:medium>person</podcast:medium>');
    expect(xml).not.toContain('<podcast:medium>publisher</podcast:medium>');
  });

  it('keeps itemGuid, role, group, rel and the rel="me" link', () => {
    const xml = generatePublisherRssFeed(parsePublisherRssFeed(MARZAL));
    expect(xml).toContain('itemGuid="https://www.ivoox.com/183053626"');
    expect(xml).toContain('<podcast:remoteItem feedGuid="album-guid" medium="music" role="guitarist" group="music" />');
    expect(xml).toContain(`<podcast:remoteItem feedGuid="${BAND_GUID}" medium="publisher" rel="member" />`);
    expect(xml).toContain('href="https://masto.es/@DavidMarzalC" rel="me"');
    expect(xml).toContain('<podcast:guid>c3837615-6274-5ae4-a041-ce67e3ba5405</podcast:guid>');
    // The person tag of the person feed itself, role and group as written.
    expect(xml).toContain('group="Administration" role="Content Manager">David Marzal</podcast:person>');

    // A second round trip changes nothing.
    expect(generatePublisherRssFeed(parsePublisherRssFeed(xml))).toBe(xml);
  });

  it('the import check does not say that MSP changes its medium', () => {
    expect(inspectFeedXml(MARZAL).map(issue => issue.code)).not.toContain('medium-changed');
  });

  it('a publisher feed still saves as publisher', () => {
    const feed = createEmptyPublisherFeed();
    expect(generatePublisherRssFeed(feed)).toContain('<podcast:medium>publisher</podcast:medium>');
    // A stored value MSP does not know is written as publisher.
    expect(generatePublisherRssFeed({ ...feed, medium: 'podcast' as never })).toContain('<podcast:medium>publisher</podcast:medium>');
  });
});

describe('finding the GUID of a credit\'s feed', () => {
  it('asks Podcast Index for a feed that states no GUID, and gives no GUID when it has none', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return String(input).startsWith('/api/pisearch')
        ? Response.json({ error: 'Feed url not found.' }, { status: 400 })
        : new Response('<rss><channel><title>x</title></channel></rss>');
    }));
    expect(await lookupLinkedFeed('https://band.example/no-guid.xml')).toMatchObject({ ok: false });
    expect(asked.some(url => url.startsWith('/api/pisearch'))).toBe(true);
  });

  it('uses the feed itself first', async () => {
    const fetchMock = vi.fn(async () => new Response(MARZAL, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await lookupLinkedFeed('https://marzal.gitlab.io/mundolibre/DavidMarzal.xml');
    expect(result).toEqual({ ok: true, feed: { feedGuid: 'c3837615-6274-5ae4-a041-ce67e3ba5405', medium: 'person', title: 'David Marzal', source: 'feed' } });
  });

  it('falls back to Podcast Index when the feed cannot be read', async () => {
    const url = 'https://band.example/publisher.xml';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      if (s.startsWith('/api/pisearch')) {
        return new Response(JSON.stringify({ feeds: [{ podcastGuid: BAND_GUID, url, title: 'The Band' }] }), { status: 200 });
      }
      return new Response('nope', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await lookupLinkedFeed(url);
    expect(result).toEqual({ ok: true, feed: { feedGuid: BAND_GUID, medium: null, title: 'The Band', source: 'podcastindex' } });
  });

  it('refuses a value that is not a URL, with no request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupLinkedFeed('ana guitar')).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
