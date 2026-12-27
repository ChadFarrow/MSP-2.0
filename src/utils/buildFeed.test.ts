import { describe, expect, it } from 'vitest';
import { buildFeeds, filesToRead, imagesOf, imageWarnings, readBuildFeedRequest, type BuildFeedResult, type FileFacts } from './buildFeed';
import { BUILD_FEED_EXAMPLE, BUILD_FEED_SCHEMA, CREDIT_ROLES, MAX_TRACKS } from './buildFeedRequest';
import { getSaveBlockers } from './feedChecks';
import type { JsonSchema } from './jsonShape';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';
import { COMMUNITY_SUPPORT_RECIPIENTS } from '../types/feed';

const NOW = new Date('2026-12-21T19:30:00.456Z');
const GUID = {
  album: '11111111-1111-4111-8111-111111111111', artist: '22222222-2222-4222-8222-222222222222',
  other: '33333333-3333-4333-8333-333333333333', song: '44444444-4444-4444-8444-444444444444'
};
const [MSP, INDEX] = COMMUNITY_SUPPORT_RECIPIENTS.map(recipient => recipient.address);

// All songs with all fields, the optional ones included.
type Request = Omit<typeof BUILD_FEED_EXAMPLE, 'tracks'> & { tracks: Partial<Required<(typeof BUILD_FEED_EXAMPLE)['tracks'][number]>>[] };
// Tests put wrong values in on purpose, so a change is not typed.
type Change = (request: Request) => unknown;
const request = (change: Change = () => {}) => {
  const copy: Request = structuredClone(BUILD_FEED_EXAMPLE);
  change(copy);
  return copy;
};
const set = (object: object, values: object) => Object.assign(object, values);

const build = (input: unknown, files?: Map<string, FileFacts>, now = NOW) => buildFeeds(readBuildFeedRequest(input), files, now);
const good = (result: BuildFeedResult) => {
  if (!result.ok) throw new Error(JSON.stringify(result.errors, null, 1));
  return result;
};
const built = (change?: Change, files?: Map<string, FileFacts>) => good(build(request(change), files));
const errors = (change: Change, files?: Map<string, FileFacts>) => {
  const result = build(request(change), files);
  return result.ok ? [] : result.errors.map(({ field, code }) => `${field} ${code}`);
};
const warnings = (change: Change) => built(change).warnings.map(({ field, code }) => `${field} ${code}`);
const albumOf = (result: ReturnType<typeof good>) => parseRssFeed(result.feeds.albumFeed.xml);
const splitsOf = (change?: Change) =>
  Object.fromEntries(albumOf(built(change)).value.recipients.map(({ address, split }) => [address, split]));

describe('a good request', () => {
  it('builds an album feed that the editor can publish', () => {
    const result = built();
    const album = albumOf(result);
    expect(getSaveBlockers({ feedType: 'album', album, publisherFeed: null }, 'hostedCreate')).toEqual([]);
    expect(album).toMatchObject({
      author: 'The Paper Lanterns', title: 'Low Tide', language: 'en', medium: 'music',
      imageUrl: BUILD_FEED_EXAMPLE.album.coverUrl, podcastGuid: result.feeds.albumFeed.guid, ownerEmail: 'band@example.com'
    });
    expect(album.tracks.map(({ title, guid, duration, enclosureLength, enclosureType, episode }) => ({ title, guid, duration, enclosureLength, enclosureType, episode }))).toEqual([
      { title: 'Harbor Lights', guid: result.feeds.tracks[0].guid, duration: '00:03:38', enclosureLength: '5242880', enclosureType: 'audio/mpeg', episode: 1 },
      { title: 'Salt on the Window', guid: result.feeds.tracks[1].guid, duration: '00:03:16', enclosureLength: '4718592', enclosureType: 'audio/mpeg', episode: 2 }
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('builds an artist feed that lists the album and the other albums, and the album links to it', () => {
    const { feeds } = built();
    const artist = parsePublisherRssFeed(feeds.artistFeed!.xml);
    expect(getSaveBlockers({ feedType: 'publisher', album: albumOf(built()), publisherFeed: artist }, 'hostedCreate')).toEqual([]);
    expect(artist).toMatchObject({ title: 'The Paper Lanterns', podcastGuid: feeds.artistFeed!.guid, imageUrl: BUILD_FEED_EXAMPLE.artist.photoUrl });
    expect(artist.remoteItems.map(({ feedGuid, feedUrl, medium }) => ({ feedGuid, feedUrl, medium }))).toEqual([
      { feedGuid: feeds.albumFeed.guid, feedUrl: BUILD_FEED_EXAMPLE.album.feedUrl, medium: 'music' },
      { ...{ feedGuid: BUILD_FEED_EXAMPLE.otherAlbums[0].guid, feedUrl: BUILD_FEED_EXAMPLE.otherAlbums[0].feedUrl }, medium: 'music' }
    ]);
    expect(parseRssFeed(feeds.albumFeed.xml).publisher).toMatchObject({ feedGuid: feeds.artistFeed!.guid, feedUrl: BUILD_FEED_EXAMPLE.album.artistFeedUrl });
    expect(feeds.artistFeed!.xml).toContain(`href="${BUILD_FEED_EXAMPLE.album.artistFeedUrl}"`);
  });

  it('builds no artist feed without artistFeedUrl, and says so when the caller has use for one', () => {
    const noArtistFeed: Change = r => set(r.album, { artistFeedUrl: undefined, artistGuid: undefined });
    expect(built(noArtistFeed).feeds.artistFeed).toBeUndefined();
    expect(warnings(noArtistFeed)).toEqual(['album.artistFeedUrl no_artist_feed']);
    expect(warnings(r => { noArtistFeed(r); r.otherAlbums = []; })).toEqual([]);
  });

  it('escapes what a person types', () => {
    const { feeds } = built(r => set(r.album, { title: 'Salt & <b>"Sand"</b>', description: ']]> & more' }));
    expect(parseRssFeed(feeds.albumFeed.xml)).toMatchObject({ title: 'Salt & <b>"Sand"</b>', description: ']]> & more' });
  });
});

describe('GUIDs and dates', () => {
  it('makes a new GUID for null, and never the same one twice', () => {
    const [a, b] = [built().feeds, built().feeds];
    const all = [a, b].flatMap(feeds => [feeds.albumFeed.guid, feeds.artistFeed!.guid, ...feeds.tracks.map(track => track.guid)]);
    expect(new Set(all).size).toBe(8);
    expect(a.tracks[0].publishedAt).toBe('2026-12-21T19:30:00Z');
  });

  it('gives the same GUIDs and dates in a second build with the returned values', () => {
    const first = built().feeds;
    const later = new Date('2027-03-01T08:00:00Z');
    const second = good(build(request(r => {
      set(r.album, { guid: first.albumFeed.guid, artistGuid: first.artistFeed!.guid });
      r.tracks.forEach((track, i) => set(track, { guid: first.tracks[i].guid, publishedAt: first.tracks[i].publishedAt }));
    }), undefined, later));
    expect(second.feeds.tracks).toEqual(first.tracks);
    expect(second.feeds.albumFeed.guid).toBe(first.albumFeed.guid);
    expect(second.feeds.artistFeed!.guid).toBe(first.artistFeed!.guid);
    expect(second.warnings).toEqual([]);
    // Nothing in the feeds differs but the time of the build.
    const withoutBuildDate = (xml: string) => xml.replace(/<lastBuildDate>.*?<\/lastBuildDate>/, '');
    expect(withoutBuildDate(second.feeds.albumFeed.xml)).toBe(withoutBuildDate(first.albumFeed.xml));
    expect(withoutBuildDate(second.feeds.artistFeed!.xml)).toBe(withoutBuildDate(first.artistFeed!.xml));
  });

  it('keeps an old song and gives a new one the date of today', () => {
    const { feeds } = built(r => {
      set(r.album, { guid: GUID.album });
      set(r.tracks[0], { guid: 'my own-guid/1', publishedAt: '2024-05-01' });
    });
    expect(feeds.tracks[0]).toEqual({ title: 'Harbor Lights', guid: 'my own-guid/1', publishedAt: '2024-05-01T00:00:00Z' });
    expect(feeds.tracks[1].publishedAt).toBe('2026-12-21T19:30:00Z');
    expect(parseRssFeed(feeds.albumFeed.xml).pubDate).toBe('Wed, 01 May 2024 00:00:00 GMT');
  });

  it('reads a time zone', () => {
    const { feeds } = built(r => set(r.tracks[0], { publishedAt: '2026-06-01T01:30:00.75+02:00' }));
    expect(feeds.tracks[0].publishedAt).toBe('2026-05-31T23:30:00Z');
  });

  it.each(['yesterday', '2026-02-31', '2026-13-01', '2026-06-01T10:00:00', '2026-06-01T25:00:00Z'])('refuses the date %s', publishedAt => {
    expect(errors(r => set(r.tracks[1], { publishedAt }))).toEqual(['tracks[1].publishedAt bad_format']);
  });

  it('asks for the GUID fields: null is an answer, a missing field is not', () => {
    expect(errors(r => {
      set(r.album, { guid: undefined, artistGuid: undefined });
      set(r.tracks[0], { guid: '', publishedAt: undefined });
    })).toEqual(['album.guid missing', 'tracks[0].guid missing', 'tracks[0].publishedAt missing', 'album.artistGuid missing']);
  });

  it('refuses one GUID for two feeds, or two songs', () => {
    expect(errors(r => set(r.album, { guid: r.otherAlbums[0].guid }))).toEqual(['otherAlbums[0].guid guid_twice']);
    expect(errors(r => set(r.album, { guid: GUID.album, artistGuid: GUID.album.toUpperCase() }))).toEqual(['album.artistGuid guid_twice']);
    expect(errors(r => r.tracks.forEach(track => set(track, { guid: GUID.song, publishedAt: '2026-01-01' })))).toEqual(['tracks[1].guid guid_duplicate']);
  });

  it('refuses one address for two feeds', () => {
    expect(errors(r => set(r.album, { artistFeedUrl: r.album.feedUrl }))).toEqual(['album.artistFeedUrl address_twice']);
    // A new GUID for an album that has one already: the caller lost the GUID.
    expect(errors(r => set(r.otherAlbums[0], { feedUrl: r.album.feedUrl }))).toEqual(['otherAlbums[0].feedUrl address_twice']);
  });

  it('lists this album once when the caller sends the whole list', () => {
    const { artistFeed } = built(r => {
      set(r.album, { guid: GUID.album });
      r.otherAlbums.push({ guid: GUID.album, feedUrl: r.album.feedUrl }, { ...r.otherAlbums[0] });
    });
    expect(artistFeed!.remoteItems.map(item => item.feedGuid)).toEqual([GUID.album, BUILD_FEED_EXAMPLE.otherAlbums[0].guid]);
  });

  it('warns when a GUID or a date looks wrong', () => {
    expect(warnings(r => set(r.tracks[0], { guid: GUID.song, publishedAt: null }))).toEqual([
      'tracks[0].publishedAt new_date', 'tracks[0].guid guid_in_new_album'
    ]);
    expect(warnings(r => set(r.album, { guid: 'low-tide' }))).toEqual(['album.guid guid_not_uuid']);
    expect(warnings(r => set(r.tracks[0], { publishedAt: '2027-01-01' }))).toEqual(['tracks[0].publishedAt published_in_future']);
  });
});

describe('splits', () => {
  const alone: Change = r => { r.splits = []; delete r.tracks[1].splits; };

  it('gives 1% to MSP 2.0 and 1% to Podcast Index once, and the rest to the artist', () => {
    expect(splitsOf(alone)).toEqual({ 'lanterns@example.com': 98, [MSP]: 1, [INDEX]: 1 });
    expect(splitsOf()).toEqual({ 'lanterns@example.com': 78, 'sam@example.com': 20, [MSP]: 1, [INDEX]: 1 });
  });

  it('puts the same rule in the artist feed, without the people of the album', () => {
    const { value } = parsePublisherRssFeed(built().feeds.artistFeed!.xml);
    expect(value.recipients.map(({ address, split }) => [address, split])).toEqual([['lanterns@example.com', 98], [MSP, 1], [INDEX, 1]]);
  });

  it('writes no value block without a Lightning address', () => {
    const noMoney: Change = r => { alone(r); set(r.artist, { lightningAddress: undefined }); };
    const { feeds } = built(noMoney);
    expect(feeds.albumFeed.xml).not.toContain('<podcast:value');
    expect(feeds.artistFeed!.xml).not.toContain('<podcast:value');
  });

  it('does not add a support split that the caller sends', () => {
    expect(splitsOf(r => { r.splits.push({ name: 'MSP 2.0', lightningAddress: MSP, split: 1 }, { name: 'Podcastindex.org', lightningAddress: INDEX, split: 1 }); }))
      .toEqual({ 'lanterns@example.com': 78, 'sam@example.com': 20, [MSP]: 1, [INDEX]: 1 });
    // One of the two, with another name, case and percent; or the address that MSP had before.
    expect(splitsOf(r => { r.splits = [{ name: 'The app', lightningAddress: MSP.toUpperCase(), split: 5 }]; })).toEqual({ 'lanterns@example.com': 94, [MSP]: 5, [INDEX]: 1 });
    expect(splitsOf(r => { r.splits = [{ name: 'MSP 2.0', lightningAddress: 'chadf@getalby.com', split: 1 }]; })).toEqual({ 'lanterns@example.com': 98, [MSP]: 1, [INDEX]: 1 });
  });

  it('refuses more than 100%, and nothing left for the artist', () => {
    const sam = (split: number): Change => r => set(r.splits[0], { split });
    expect(errors(sam(97))).toEqual([]);
    expect(errors(sam(98))).toEqual(['splits splits_leave_nothing']);
    expect(errors(sam(99))).toEqual(['splits splits_over_100']);
    const result = build(request(sam(99)));
    expect(result.ok ? '' : result.errors[0].message).toBe('The splits add up to 99%. MSP 2.0 and Podcast Index get 2% together, and the artist gets the rest. So the other people can have 97% at most.');
  });

  it('takes splits without the address of the artist, and warns when they are not 100%', () => {
    const noArtist = (split: number): Change => r => { delete r.tracks[1].splits; set(r.artist, { lightningAddress: undefined }); set(r.splits[0], { split }); };
    expect(splitsOf(noArtist(98))).toEqual({ 'sam@example.com': 98, [MSP]: 1, [INDEX]: 1 });
    expect(warnings(noArtist(98))).toEqual([]);
    expect(warnings(noArtist(50))).toEqual(['splits splits_under_100']);
    expect(errors(noArtist(99))).toEqual(['splits splits_over_100']);
  });

  it('refuses a split for the artist, a split twice, and a feed that pays only the support addresses', () => {
    expect(errors(r => set(r.splits[0], { lightningAddress: 'Lanterns@example.com' }))).toEqual(['splits[0].lightningAddress split_is_artist']);
    expect(errors(r => { r.splits.push({ ...r.splits[0] }); })).toEqual(['splits[1].lightningAddress split_twice']);
    expect(errors(r => { set(r.artist, { lightningAddress: undefined }); r.splits = [{ name: 'MSP', lightningAddress: MSP, split: 1 }]; })).toEqual(['artist.lightningAddress no_payee']);
  });

  it.each(['lanterns', 'lanterns@example', 'https://example.com', '03'.repeat(33)])('refuses %s as a Lightning address', lightningAddress => {
    expect(errors(r => { set(r.artist, { lightningAddress }); set(r.splits[0], { lightningAddress }); })).toEqual([
      'artist.lightningAddress bad_lightning_address', 'splits[0].lightningAddress bad_lightning_address'
    ]);
  });
});

describe('the splits of one song', () => {
  const songSplits = (change?: Change) => albumOf(built(change)).tracks.map(({ overrideValue, value }) =>
    (overrideValue ? Object.fromEntries(value!.recipients.map(({ address, split }) => [address, split])) : 'album'));

  it('take the place of the splits of the album, with the same rule', () => {
    expect(songSplits()).toEqual(['album', { 'lanterns@example.com': 68, 'june@example.com': 30, [MSP]: 1, [INDEX]: 1 }]);
    expect(splitsOf()).toEqual({ 'lanterns@example.com': 78, 'sam@example.com': 20, [MSP]: 1, [INDEX]: 1 });
    // Everyone, also an app that reads only the song, gets the 1% once.
    expect(songSplits(r => { r.tracks[1].splits!.push({ name: 'MSP 2.0', lightningAddress: MSP, split: 1 }); })[1]).toEqual({ 'lanterns@example.com': 68, 'june@example.com': 30, [MSP]: 1, [INDEX]: 1 });
  });

  it('give the rest to the artist alone when the list is empty', () => {
    expect(songSplits(r => { r.tracks[1].splits = []; })[1]).toEqual({ 'lanterns@example.com': 98, [MSP]: 1, [INDEX]: 1 });
  });

  it('are refused at the song, by the rules of the album', () => {
    const song = (splits: Request['splits']): Change => r => { r.tracks[1].splits = splits; };
    const june = BUILD_FEED_EXAMPLE.tracks[1].splits![0];
    expect(errors(song([{ ...june, split: 98 }]))).toEqual(['tracks[1].splits splits_leave_nothing']);
    expect(errors(song([june, june]))).toEqual(['tracks[1].splits[1].lightningAddress split_twice']);
    expect(errors(song([{ ...june, lightningAddress: 'june' }]))).toEqual(['tracks[1].splits[0].lightningAddress bad_lightning_address']);
    expect(errors(song([{ ...june, lightningAddress: 'lanterns@example.com' }]))).toEqual(['tracks[1].splits[0].lightningAddress split_is_artist']);
    const result = build(request(song([{ ...june, split: 0.5 }])));
    expect(result.ok ? [] : result.errors).toEqual([{ field: 'tracks[1].splits[0].split', code: 'wrong_type', message: 'Song 2: Split 1: Percent must be a whole number.' }]);
  });

  it('never leave a song with no one to pay while the album has someone', () => {
    const noArtist = (splits: Request['splits']): Change => r => { set(r.artist, { lightningAddress: undefined }); r.tracks[1].splits = splits; };
    expect(errors(noArtist([]))).toEqual(['tracks[1].splits no_payee']);
    expect(errors(noArtist([{ name: 'MSP', lightningAddress: MSP, split: 1 }]))).toContain('tracks[1].splits no_payee');
  });
});

describe('the fields that a feed can do without', () => {
  it('put into the album feed what the form of the editor puts there', () => {
    expect(albumOf(built(r => set(r.album, { explicit: true, locationAbout: 'Robin Hood\'s Bay, UK' })))).toMatchObject({
      explicit: true, keywords: 'folk, harbor, duo',
      locations: [{ text: 'Whitby, UK', rel: 'creator' }, { text: "Robin Hood's Bay, UK", rel: 'subject' }],
      funding: BUILD_FEED_EXAMPLE.album.funding,
      podcastImages: [{ href: BUILD_FEED_EXAMPLE.album.extraImages[0].url, purpose: 'banner', alt: 'A boat shed at dusk' }],
      persons: [
        { name: 'Mara Lantern', href: 'https://paperlanterns.example.com/mara', roles: [{ group: 'music', role: 'vocalist' }, { group: 'writing', role: 'songwriter' }] },
        { name: 'Sam Reef', roles: [{ group: 'music', role: 'drummer' }] }
      ]
    });
  });

  it('put into a song its art, lyrics, words, credits and mark', () => {
    const [first, second] = albumOf(built(r => set(r.tracks[1], { explicit: true }))).tracks;
    expect(second).toMatchObject({
      description: 'Written in the last week of October.', trackArtUrl: 'https://paperlanterns.example.com/low-tide/02.jpg', explicit: true,
      transcriptUrl: 'https://paperlanterns.example.com/low-tide/02.srt', transcriptType: 'application/x-subrip', overridePersons: true,
      persons: [{ name: 'Mara Lantern' }, { name: 'June Oar', roles: [{ group: 'music', role: 'guitarist' }, { group: 'creative direction', role: 'producer' }] }]
    });
    expect(first).toMatchObject({ explicit: false, overridePersons: false, overrideValue: false });
    expect(first.transcriptUrl || first.description).toBeFalsy();
  });

  it('take the public Nostr key of the artist and of a person, and refuse another key', () => {
    const npub = `npub1${'q'.repeat(58)}`;
    const album = albumOf(built(r => { set(r.artist, { npub }); set(r.album.credits[0], { npub, photoUrl: 'https://example.com/mara.jpg' }); }));
    expect(album).toMatchObject({ artistNpub: npub, persons: [{ npub, img: 'https://example.com/mara.jpg' }, {}] });
    expect(errors(r => { set(r.artist, { npub: `nsec1${'q'.repeat(58)}` }); set(r.album.credits[0], { npub: 'mara' }); })).toEqual(['artist.npub bad_format', 'album.credits[0].npub bad_format']);
  });

  it('take every role of the editor, and name the roles when one is not known', () => {
    for (let i = 0; i < CREDIT_ROLES.length; i += 10) {
      const roles = CREDIT_ROLES.slice(i, i + 10);
      expect(albumOf(built(r => set(r.album.credits[0], { roles }))).persons[0].roles.map(({ role }) => role)).toEqual(roles);
    }
    const result = build(request(r => set(r.tracks[1].credits![0], { roles: ['singer'] })));
    expect(result.ok ? [] : result.errors).toEqual([{ field: 'tracks[1].credits[0].roles[0]', code: 'not_in_list', message: expect.stringMatching(/^Song 2: Credit 1: Role 1 cannot be "singer"\. Take one of these: band, vocalist, /) }]);
  });

  it.each([['02.vtt', 'text/vtt'], ['02.VTT?v=2', 'text/vtt'], ['02.json', 'application/json'], ['02.txt', 'text/plain'], ['02.html#a', 'text/html']])('know the type of the lyrics file %s', (file, type) => {
    const change: Change = r => set(r.tracks[1], { lyricsUrl: `https://example.com/${file}` });
    expect(albumOf(built(change)).tracks[1].transcriptType).toBe(type);
    expect(warnings(change)).toEqual([]);
  });

  it('warn when the type of a lyrics file is not known', () => {
    expect(warnings(r => set(r.tracks[1], { lyricsUrl: 'https://example.com/lyrics' }))).toEqual(['tracks[1].lyricsUrl lyrics_type_unknown']);
  });

  it('are the same after a second build, and gone when the request leaves them out', () => {
    const second = albumOf(built(r => r.tracks.reverse())).tracks[0];
    expect(second).toMatchObject({ title: 'Salt on the Window', overrideValue: true, overridePersons: true });
    const less = albumOf(built(r => { r.tracks = [r.tracks[0]]; r.album.credits = []; r.album.funding = []; }));
    expect([less.persons, less.funding]).toEqual([[], []]);
  });

  it('refuse what is not true or false, a purpose that is not known, and a place that is too long', () => {
    expect(errors(r => { set(r.album, { explicit: 'yes', location: 'x'.repeat(129) }); set(r.album.extraImages[0], { purpose: 'wide' }); set(r.tracks[1], { explicit: 1 }); }))
      .toEqual(['album.explicit wrong_type', 'album.location too_long', 'album.extraImages[0].purpose not_in_list', 'tracks[1].explicit wrong_type']);
  });
});

describe('mistakes', () => {
  // An address that webAddresses() does not list goes into the feed with no check.
  it('checks every web address and Lightning address of the schema', () => {
    const paths: (string | number)[][] = [];
    const walk = (schema: JsonSchema, path: (string | number)[]): void => {
      if (schema.properties) Object.entries(schema.properties).forEach(([name, part]) => walk(part, [...path, name]));
      else if (schema.items) walk(schema.items, [...path, 0]);
      else if (/url$|^website$|^lightningAddress$/i.test(String(path.at(-1)))) paths.push(path);
    };
    walk(BUILD_FEED_SCHEMA, []);
    expect(paths.length).toBeGreaterThan(16);
    for (const path of paths) {
      const input = request(r => { r.tracks = [r.tracks[1]]; });
      let at = input as unknown as Record<string | number, never>;
      for (const step of path.slice(0, -1)) at = at[step];
      at[path.at(-1)!] = 'javascript:alert(1)' as never;
      const field = path.reduce<string>((text, step) => (typeof step === 'number' ? `${text}[${step}]` : text ? `${text}.${step}` : step), '');
      const result = build(input);
      expect(result.ok ? [] : result.errors.map(error => error.field), field).toContain(field);
    }
  });

  it('reports all of them at once, each at its field', () => {
    expect(errors(r => {
      set(r.artist, { name: '', lightningAddress: 'nobody', bio: undefined });
      set(r.album, { description: undefined, coverUrl: 'cover.jpg', feedUrl: "https://example.com/it's.xml" });
      set(r.splits[0], { split: 99 });
      set(r.tracks[1], { title: '  ', mp3Url: 'https://example.com/my song.mp3', durationSeconds: undefined });
    }).sort()).toEqual([
      'album.coverUrl url_scheme', 'album.description missing', 'album.feedUrl bad_feed_address',
      'artist.bio missing', 'artist.lightningAddress bad_lightning_address', 'artist.name missing',
      'tracks[1].durationSeconds duration_not_read', 'tracks[1].mp3Url url_whitespace', 'tracks[1].title missing',
      'splits splits_over_100'
    ].sort());
  });

  // Each rule of the Save gate must land on a field that the caller knows.
  it('finds a field for every rule of the editor that can refuse a feed', () => {
    const result = build({});
    if (result.ok) throw new Error('an empty request was built');
    expect(result.errors.map(issue => issue.field).filter(field => !field)).toEqual([]);
    const empty = build({ artist: {}, album: { artistFeedUrl: 'https://example.com/artist.xml' }, tracks: [{}] });
    expect(empty.ok ? [] : empty.errors.map(issue => issue.field).sort()).toEqual([
      'album.artistGuid', 'album.coverUrl', 'album.description', 'album.feedUrl', 'album.guid', 'album.title', 'artist.bio', 'artist.name',
      'tracks[0].durationSeconds', 'tracks[0].guid', 'tracks[0].lengthBytes', 'tracks[0].mp3Url', 'tracks[0].publishedAt', 'tracks[0].title'
    ]);
  });

  it.each(['https://user:secret@example.com/a.mp3', 'https://'])('refuses the address %s', mp3Url => {
    expect(errors(r => set(r.tracks[0], { mp3Url }))).toHaveLength(1);
  });

  it(`takes ${MAX_TRACKS} songs at most`, () => {
    const songs = (count: number): Change => r => { r.tracks = Array.from({ length: count }, (_, i) => ({ ...r.tracks[0], mp3Url: `https://example.com/${i}.mp3` })); };
    expect(errors(songs(MAX_TRACKS))).toEqual([]);
    expect(errors(songs(MAX_TRACKS + 1))).toEqual(['tracks too_many']);
  });
});

describe('files', () => {
  const noFacts: Change = r => r.tracks.forEach(track => set(track, { lengthBytes: undefined, durationSeconds: undefined }));
  const [one, two] = BUILD_FEED_EXAMPLE.tracks.map(track => track.mp3Url);

  it('reads only the files with a value missing and a correct address, each once', () => {
    expect(filesToRead(readBuildFeedRequest(request()))).toEqual([]);
    expect(filesToRead(readBuildFeedRequest(request(noFacts)))).toEqual([one, two]);
    expect(filesToRead(readBuildFeedRequest(request(r => { noFacts(r); set(r.tracks[1], { mp3Url: one }); })))).toEqual([one]);
    expect(filesToRead(readBuildFeedRequest(request(r => { noFacts(r); set(r.tracks[1], { mp3Url: 'https://u:p@example.com/a.mp3' }); })))).toEqual([one]);
  });

  it('uses what was read, and the value of the caller before it', () => {
    const files = new Map([[one, { bytes: 3_000_000, seconds: 100.6 }], [two, { bytes: 4_000_000, seconds: 200 }]]);
    const { feeds } = built(r => { noFacts(r); set(r.tracks[1], { durationSeconds: 61 }); }, files);
    expect(parseRssFeed(feeds.albumFeed.xml).tracks.map(track => [track.enclosureLength, track.duration])).toEqual([['3000000', '00:01:41'], ['4000000', '00:01:01']]);
  });

  it('says what to send when a file could not be read', () => {
    const files = new Map([[one, { bytes: null, seconds: null }], [two, { bytes: 4_000_000, seconds: null }]]);
    const result = build(request(noFacts), files);
    expect(result.ok ? [] : result.errors.map(({ field, code }) => `${field} ${code}`)).toEqual([
      'tracks[0].durationSeconds duration_not_read', 'tracks[0].lengthBytes size_not_read', 'tracks[1].durationSeconds duration_not_read'
    ]);
    expect(result.ok ? '' : result.errors[1].message).toContain('send lengthBytes');
  });
});

describe('warnings', () => {
  it('sees two songs with one file', () => {
    expect(warnings(r => set(r.tracks[1], { mp3Url: r.tracks[0].mp3Url }))).toEqual(['tracks[1].mp3Url same_file']);
  });

  it('has the "Should fix" rules of the editor', () => {
    expect(warnings(r => set(r.artist, { website: undefined }))).toEqual(['artist.website channel_link_missing']);
    expect(warnings(r => set(r.tracks[0], { mp3Url: 'http://example.com/a.mp3' }))).toEqual(['tracks[0].mp3Url url_http']);
    expect(warnings(r => set(r.otherAlbums[0], { feedUrl: 'https://wavlake.com/feed/music/1' }))).toEqual(['otherAlbums publisher_item_platform']);
  });

  it('has the rules of the editor for a picture, at the field of the picture', () => {
    const { album, artistFeed } = built();
    const [cover, wide, song, photo] = imagesOf(album, artistFeed);
    expect([cover, wide, song, photo]).toEqual([BUILD_FEED_EXAMPLE.album.coverUrl, BUILD_FEED_EXAMPLE.album.extraImages[0].url, BUILD_FEED_EXAMPLE.tracks[1].artUrl, BUILD_FEED_EXAMPLE.artist.photoUrl]);
    const check = (results: Parameters<typeof imageWarnings>[2]) => imageWarnings(album, artistFeed, results).map(({ field, code }) => `${field} ${code}`);
    expect(check({ [cover]: { status: 'ok', width: 3000, height: 3000 }, [photo]: { status: 'ok' } })).toEqual([]);
    expect(check({ [cover]: { status: 'ok', width: 600, height: 600 }, [photo]: { status: 'ok', width: 1600, height: 900 } })).toEqual(['album.coverUrl artwork_size', 'artist.photoUrl artwork_not_square']);
    expect(check({ [cover]: { status: 'broken' }, [photo]: { status: 'broken' } })).toEqual(['album.coverUrl link_broken', 'artist.photoUrl link_broken']);
    // Only a cover must be square.
    expect(check({ [wide]: { status: 'ok', width: 3000, height: 1000 }, [song]: { status: 'ok', width: 3000, height: 1000 } })).toEqual(['tracks[1].artUrl artwork_not_square']);
    expect(check({ [wide]: { status: 'broken' }, [song]: { status: 'broken' } })).toEqual(['album.extraImages[0].url link_broken', 'tracks[1].artUrl link_broken']);
  });
});
