import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  applyPlace,
  createEmptyLocation,
  locationList,
  locationProblems,
  placeSearchUrl,
  searchPlaces,
  toPlaceMatch,
  MAX_LOCATION_TEXT,
} from './location';
import { parseRssFeed, parsePublisherRssFeed } from './xmlParser';
import { generateRssFeed, generatePublisherRssFeed } from './xmlGenerator';
import { getShouldFixIssues } from './feedChecks';
import { createEmptyAlbum, createEmptyPublisherFeed } from '../types/feed';

const feedXml = (channelExtra: string, itemExtra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" version="2.0">
  <channel>
    <title>Test Feed</title>
    <itunes:author>Test Artist</itunes:author>
    <description>A test feed</description>
    <language>en</language>
    <podcast:medium>music</podcast:medium>
    ${channelExtra}
    <item>
      <title>Track 1</title>
      <guid isPermaLink="false">track-guid-1</guid>
      <enclosure url="https://example.com/1.mp3" length="1234567" type="audio/mpeg"/>
      <itunes:duration>03:45</itunes:duration>
      ${itemExtra}
    </item>
  </channel>
</rss>`;

const CREATOR = '<podcast:location rel="creator" geo="geo:30.2711286,-97.7436995" osm="R113314" country="US">Austin</podcast:location>';
const SUBJECT = '<podcast:location rel="subject" geo="geo:-27.8611449,153.3162701" osm="R16317988" country="AU">Dreamworld</podcast:location>';

const locationTags = (xml: string) => xml.match(/<podcast:location[^>]*>[^<]*<\/podcast:location>/g) ?? [];

describe('podcast:location import', () => {
  it('reads every channel location with its attributes', () => {
    const album = parseRssFeed(feedXml(CREATOR + SUBJECT));
    expect(album.locations).toEqual([
      { text: 'Austin', rel: 'creator', geo: 'geo:30.2711286,-97.7436995', osm: 'R113314', country: 'US' },
      { text: 'Dreamworld', rel: 'subject', geo: 'geo:-27.8611449,153.3162701', osm: 'R16317988', country: 'AU' },
    ]);
    // Modelled, so not also in the passthrough (it would be written twice).
    expect(album.unknownChannelElements?.['podcast:location']).toBeUndefined();
  });

  it('keeps a text-only location without inventing attributes', () => {
    const album = parseRssFeed(feedXml('<podcast:location>Hogwarts</podcast:location>'));
    expect(album.locations).toEqual([{ text: 'Hogwarts' }]);
  });

  it('gives a feed without the tag an empty list', () => {
    expect(parseRssFeed(feedXml('')).locations).toEqual([]);
  });

  it('reads publisher feed locations', () => {
    const publisher = parsePublisherRssFeed(feedXml(CREATOR).replace('<podcast:medium>music', '<podcast:medium>publisher'));
    expect(publisher.locations).toEqual([
      { text: 'Austin', rel: 'creator', geo: 'geo:30.2711286,-97.7436995', osm: 'R113314', country: 'US' },
    ]);
    expect(publisher.unknownChannelElements?.['podcast:location']).toBeUndefined();
  });
});

describe('podcast:location round trip', () => {
  it('writes channel locations once each, in order', () => {
    const xml = generateRssFeed(parseRssFeed(feedXml(CREATOR + SUBJECT)));
    expect(locationTags(xml)).toEqual([CREATOR, SUBJECT]);
  });

  it('keeps item-level locations through the passthrough', () => {
    const item = '<podcast:location rel="subject" country="GB">Marlow</podcast:location>';
    const xml = generateRssFeed(parseRssFeed(feedXml(CREATOR, item)));
    const tags = locationTags(xml);
    expect(tags).toHaveLength(2);
    expect(tags[0]).toBe(CREATOR);
    expect(xml).toContain('>Marlow</podcast:location>');
  });

  it('is stable on a second save', () => {
    const first = generateRssFeed(parseRssFeed(feedXml(CREATOR + SUBJECT)));
    expect(generateRssFeed(parseRssFeed(first))).toBe(first);
  });

  it('writes publisher feed locations', () => {
    const publisher = { ...createEmptyPublisherFeed(), title: 'P', locations: [{ text: 'Austin', rel: 'creator', country: 'US' }] };
    expect(locationTags(generatePublisherRssFeed(publisher))).toEqual([
      '<podcast:location rel="creator" country="US">Austin</podcast:location>',
    ]);
  });

  it('leaves out a location without a place name, and escapes the rest', () => {
    const album = {
      ...createEmptyAlbum(),
      locations: [
        { text: '   ', rel: 'creator', geo: 'geo:1,2' },
        { text: 'Tom & Jerry\'s <Place>', rel: 'subject', geo: ' geo:1,2 ', osm: '' },
      ],
    };
    expect(locationTags(generateRssFeed(album))).toEqual([
      '<podcast:location rel="subject" geo="geo:1,2">Tom &amp; Jerry&apos;s &lt;Place&gt;</podcast:location>',
    ]);
  });

  it('survives a damaged draft', () => {
    const album = { ...createEmptyAlbum(), locations: 'nope' as unknown as [] };
    expect(() => generateRssFeed(album)).not.toThrow();
    expect(locationList([null, 3, [], { text: 'Ok' }, { text: 5 }])).toEqual([{ text: 'Ok' }]);
  });
});

describe('locationProblems', () => {
  it('accepts the spec examples', () => {
    expect(locationProblems({ text: 'Austin', rel: 'creator', geo: 'geo:30.2711286,-97.7436995', osm: 'R113314', country: 'US' })).toEqual([]);
    expect(locationProblems({ text: 'Gitmo Nation', geo: 'geo:39.7837304,-100.445882;u=3900000', osm: 'R148838', country: 'US' })).toEqual([]);
    expect(locationProblems({ text: 'Paris', osm: 'R7444#188' })).toEqual([]);
    expect(locationProblems({ text: 'Hogwarts', rel: 'subject' })).toEqual([]);
  });

  it('reports a blank name and nothing else', () => {
    const problems = locationProblems({ text: ' ', geo: 'bad' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/no place name/);
  });

  it('reports bad attributes and a long name', () => {
    const problems = locationProblems({ text: 'x'.repeat(MAX_LOCATION_TEXT + 1), geo: '30.1,97.2', osm: '113314', country: 'usa' });
    expect(problems).toHaveLength(4);
  });

  it('shows in the Feed check for albums and publishers', () => {
    const album = { ...createEmptyAlbum(), locations: [{ text: 'Austin', country: 'Texas' }] };
    const albumIssues = getShouldFixIssues({ feedType: 'album', album, publisherFeed: null })
      .filter(issue => issue.code === 'location-invalid');
    expect(albumIssues).toHaveLength(1);
    expect(albumIssues[0].message).toMatch(/^Location 1 \("Austin"\): The country "Texas"/);
    expect(albumIssues[0].area).toBe('feed');

    const publisherFeed = { ...createEmptyPublisherFeed(), locations: [{ text: '' }] };
    const publisherIssues = getShouldFixIssues({ feedType: 'publisher', album: createEmptyAlbum(), publisherFeed })
      .filter(issue => issue.code === 'location-invalid');
    expect(publisherIssues).toHaveLength(1);
  });
});

describe('OpenStreetMap lookup', () => {
  afterEach(() => vi.unstubAllGlobals());

  const austin = {
    osm_type: 'relation',
    osm_id: 113314,
    lat: '30.2711286',
    lon: '-97.7436995',
    name: 'Austin',
    display_name: 'Austin, Travis County, Texas, United States',
    address: { country_code: 'us' },
  };

  it('maps a Nominatim result to the tag attributes', () => {
    expect(toPlaceMatch(austin)).toEqual({
      label: 'Austin, Travis County, Texas, United States',
      name: 'Austin',
      geo: 'geo:30.2711286,-97.7436995',
      osm: 'R113314',
      country: 'US',
    });
    expect(toPlaceMatch({ ...austin, osm_type: 'node', osm_id: '42' })?.osm).toBe('N42');
    expect(toPlaceMatch({ ...austin, osm_type: 'way' })?.osm).toBe('W113314');
  });

  it('skips a result without an OSM id or a point', () => {
    expect(toPlaceMatch({ ...austin, osm_type: undefined })).toBeNull();
    expect(toPlaceMatch({ ...austin, lat: 'x' })).toBeNull();
  });

  it('keeps a typed place name and takes the rest from the pick', () => {
    const place = toPlaceMatch(austin)!;
    expect(applyPlace({ text: 'ATX', rel: 'creator' }, place)).toEqual({
      text: 'ATX', rel: 'creator', geo: place.geo, osm: 'R113314', country: 'US',
    });
    expect(applyPlace({ text: '', rel: 'creator' }, place).text).toBe('Austin');
  });

  it('builds the search URL with the feed language', () => {
    const url = new URL(placeSearchUrl(' Austin, TX ', 'en'));
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(url.searchParams.get('q')).toBe('Austin, TX');
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(url.searchParams.get('accept-language')).toBe('en');
  });

  it('sends one request and returns usable matches', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [austin, { osm_type: 'relation' }] });
    vi.stubGlobal('fetch', fetchMock);
    const matches = await searchPlaces('Austin', 'en');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(matches.map(m => m.osm)).toEqual(['R113314']);
  });

  it('sends nothing for an empty name and rejects on an HTTP error', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => [] });
    vi.stubGlobal('fetch', fetchMock);
    expect(await searchPlaces('  ', 'en')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(searchPlaces('Austin', 'en')).rejects.toThrow(/429/);
  });

  it('starts a new row as Made in (rel="creator")', () => {
    expect(createEmptyLocation()).toEqual({ text: '', rel: 'creator' });
  });
});
