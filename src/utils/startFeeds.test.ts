import { describe, expect, it } from 'vitest';
import { getSaveBlockers, getShouldFixIssues, type FeedSnapshot } from './feedChecks';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';
import {
  artistShare, buildStartFeeds, createStartDraft, editDraft, furthestStep, readStartDraft,
  startFeedUrls, startFileNames, startNotes, stepProblems, takenFiles, UNREAD_SIZE, type StartDraft
} from './startFeeds';

const START = new Date('2026-12-21T10:00:00.400Z');

const sharer = (change: Partial<StartDraft['sharers'][number]> = {}) =>
  ({ id: 's1', name: 'Mia', address: 'mia@wallet.example', percent: '20', ...change });

const complete = (change: Partial<StartDraft> = {}): StartDraft => ({
  ...createStartDraft('en-US', START),
  artistName: 'The Paper Lanterns',
  website: 'https://band.example',
  songTitle: 'Low Tide',
  mp3Url: 'https://band.example/music/low-tide.mp3',
  coverUrl: 'https://band.example/music/low-tide.jpg',
  songText: 'A song about the sea.',
  duration: '00:03:25',
  fileSize: '3280000',
  place: 'folder',
  folderUrl: 'https://band.example/music',
  ...change
});

const fields = (draft: StartDraft, step: Parameters<typeof stepProblems>[1]) => stepProblems(draft, step).map(p => p.field);

describe('buildStartFeeds', () => {
  it.each([['without support', {}], ['with a Lightning address', { lightningAddress: 'band@wallet.example', sharers: [sharer()] }]])(
    'makes two feeds that the editor has nothing to say about, %s', (_name, change) => {
      const { album, publisher } = buildStartFeeds(complete(change));
      const snapshots: FeedSnapshot[] = [
        { feedType: 'album', album, publisherFeed: null },
        { feedType: 'publisher', album, publisherFeed: publisher }
      ];
      for (const snapshot of snapshots) {
        expect(getSaveBlockers(snapshot, 'hostedCreate')).toEqual([]);
        expect(getShouldFixIssues(snapshot)).toEqual([]);
      }
    });

  it('writes the answers into the song feed', () => {
    const album = parseRssFeed(buildStartFeeds(complete({ explicit: true, supportUrl: 'https://patreon.com/lanterns' })).songXml);
    expect(album).toMatchObject({
      title: 'Low Tide', author: 'The Paper Lanterns', description: 'A song about the sea.', medium: 'music',
      link: 'https://band.example', language: 'en', imageUrl: 'https://band.example/music/low-tide.jpg', explicit: true
    });
    expect(album.funding).toEqual([{ url: 'https://patreon.com/lanterns', text: 'Support The Paper Lanterns' }]);
    expect(album.tracks).toHaveLength(1);
    expect(album.tracks[0]).toMatchObject({
      title: 'Low Tide', enclosureUrl: 'https://band.example/music/low-tide.mp3', enclosureLength: '3280000',
      enclosureType: 'audio/mpeg', duration: '00:03:25', explicit: true
    });
  });

  it('links both feeds by GUID and address when the folder is known', () => {
    const draft = complete();
    const { songXml, artistXml } = buildStartFeeds(draft);
    const song = parseRssFeed(songXml);
    const artist = parsePublisherRssFeed(artistXml);
    expect(song.publisher).toMatchObject({ feedGuid: draft.artistFeedGuid, feedUrl: 'https://band.example/music/artist-page.xml' });
    expect(artist.podcastGuid).toBe(draft.artistFeedGuid);
    expect(artist.sourceUrl).toBe('https://band.example/music/artist-page.xml');
    expect(artist.remoteItems).toEqual([expect.objectContaining({
      feedGuid: draft.songFeedGuid, feedUrl: 'https://band.example/music/low_tide.xml', title: 'Low Tide', medium: 'music'
    })]);
  });

  it('links both feeds by GUID only when the address comes after the upload', () => {
    // An address typed on page 6 must not reach the files: they are online already.
    const draft = complete({ place: 'later', songFeedUrl: 'https://cdn.example/1.xml', artistFeedUrl: 'https://cdn.example/2.xml' });
    const { songXml, artistXml } = buildStartFeeds(draft);
    expect(parseRssFeed(songXml).publisher?.feedGuid).toBe(draft.artistFeedGuid);
    expect(parsePublisherRssFeed(artistXml).remoteItems[0].feedGuid).toBe(draft.songFeedGuid);
    expect(songXml + artistXml).not.toContain('feedUrl=');
    expect(songXml + artistXml).not.toContain('cdn.example');
    expect(artistXml).not.toContain('atom:link');
  });

  it('gives the artist what the others leave', () => {
    const { album, publisher } = buildStartFeeds(complete({ lightningAddress: 'band@wallet.example', sharers: [sharer()] }));
    const splits = (list: { name: string; split: number }[]) => list.map(r => [r.name, r.split]);
    expect(splits(album.value.recipients)).toEqual([['The Paper Lanterns', 78], ['Mia', 20], ['MSP 2.0', 1], ['Podcastindex.org', 1]]);
    expect(splits(publisher.value.recipients)).toEqual([['The Paper Lanterns', 98], ['MSP 2.0', 1], ['Podcastindex.org', 1]]);
  });

  it('writes payment addresses in lower case, as wallets give them', () => {
    const draft = complete({ lightningAddress: 'Band@Wallet.example', sharers: [sharer({ address: 'MIA@wallet.example', percent: '20%' })] });
    expect(buildStartFeeds(draft).album.value.recipients.slice(0, 2)).toMatchObject([{ address: 'band@wallet.example', split: 78 }, { address: 'mia@wallet.example', split: 20 }]);
  });

  it('writes no payment block without a Lightning address', () => {
    const { songXml, artistXml } = buildStartFeeds(complete());
    expect(songXml + artistXml).not.toContain('podcast:value');
  });

  it('gives the same files each time', () => {
    const draft = complete({ lightningAddress: 'band@wallet.example' });
    const [first, second] = [buildStartFeeds(draft), buildStartFeeds(draft)];
    expect(second.songXml).toBe(first.songXml);
    expect(second.artistXml).toBe(first.artistXml);
  });

  it('fills the artist page from the song when the artist left it empty', () => {
    expect(buildStartFeeds(complete()).publisher).toMatchObject({
      title: 'The Paper Lanterns', author: 'The Paper Lanterns', description: 'Music by The Paper Lanterns',
      imageUrl: 'https://band.example/music/low-tide.jpg'
    });
    expect(buildStartFeeds(complete({ artistText: 'Two friends.', photoUrl: 'https://band.example/us.jpg' })).publisher)
      .toMatchObject({ description: 'Two friends.', imageUrl: 'https://band.example/us.jpg' });
  });

  it('estimates the size from the length when nobody could read it', () => {
    const track = buildStartFeeds(complete({ fileSize: '' })).album.tracks[0];
    expect(track).toMatchObject({ enclosureLength: String(205 * 16000), enclosureLengthGuess: true });
    expect(buildStartFeeds(complete({ fileSize: UNREAD_SIZE })).album.tracks[0]).toMatchObject({ enclosureLength: String(205 * 16000), enclosureLengthGuess: true });
  });

  it('writes a typed length in full', () => {
    expect(buildStartFeeds(complete({ duration: '3:25' })).songXml).toContain('<itunes:duration>00:03:25</itunes:duration>');
  });

  it('uses the support link as the website when there is no website', () => {
    expect(buildStartFeeds(complete({ website: '', supportUrl: 'https://patreon.com/lanterns' })).album.link).toBe('https://patreon.com/lanterns');
  });
});

describe('file names and addresses', () => {
  it('puts both files in the folder, with or without a slash at its end', () => {
    const urls = { song: 'https://band.example/music/low_tide.xml', artist: 'https://band.example/music/artist-page.xml' };
    expect(startFeedUrls(complete())).toEqual(urls);
    expect(startFeedUrls(complete({ folderUrl: 'https://band.example/music/' }))).toEqual(urls);
  });
  it('keeps the two names apart', () => {
    expect(startFileNames(complete({ songTitle: 'Artist-page' }))).toEqual({ song: 'artist-page-song.xml', artist: 'artist-page.xml' });
  });
  it('uses the typed addresses when they come after the upload', () => {
    expect(startFeedUrls(complete({ place: 'later', songFeedUrl: 'https://cdn.example/1.xml', artistFeedUrl: '' })))
      .toEqual({ song: 'https://cdn.example/1.xml', artist: '' });
  });
});

describe('createStartDraft', () => {
  it.each([['de-AT', 'de'], ['en', 'en'], ['sv-SE', 'en'], [undefined, 'en']])('takes the language %s as %s', (browser, language) => {
    expect(createStartDraft(browser).language).toBe(language);
  });
});

describe('takenFiles', () => {
  const taken = (change: Partial<StartDraft> = {}) => { const draft = complete(change); return editDraft(draft, takenFiles(draft)); };
  it('keeps the name and the address of the song file after a download, also when the title changes', () => {
    const edited = editDraft(taken(), { songTitle: 'High Tide' });
    expect(startFileNames(edited).song).toBe('low_tide.xml');
    expect(startFeedUrls(edited).song).toBe('https://band.example/music/low_tide.xml');
    expect(buildStartFeeds(edited).album).toMatchObject({ title: 'High Tide', sourceFileName: 'low_tide.xml' });
    expect(startFileNames(readStartDraft(JSON.parse(JSON.stringify(edited)))!).song).toBe('low_tide.xml');
  });
  it('follows the title until then', () => {
    expect(startFileNames(editDraft(complete(), { songTitle: 'High Tide' })).song).toBe('high_tide.xml');
  });
  it('does not date the files, and a size that arrives later finds its place taken', () => {
    const draft = complete({ told: { song: 'yes', artist: 'yes' }, fileSize: '' });
    expect(editDraft(draft, takenFiles(draft), new Date('2027-01-01'))).toEqual({ ...draft, songFile: 'low_tide.xml', fileSize: UNREAD_SIZE });
    expect(taken().fileSize).toBe('3280000');
  });
});

describe('editDraft', () => {
  const told = { song: 'yes', artist: 'unsure' } as const;
  it('dates the files again and forgets the announcement when an answer changes', () => {
    const draft = complete({ told });
    const edited = editDraft(draft, { songTitle: 'High Tide' }, new Date('2026-12-22T08:30:15.900Z'));
    expect(edited.changedAt).toBe('Tue, 22 Dec 2026 08:30:15 GMT');
    expect(edited.told).toEqual({ song: 'no', artist: 'no' });
    expect(edited.publishedAt).toBe(draft.publishedAt);
    expect(edited.trackGuid).toBe(draft.trackGuid);
  });
  it.each([{ step: 'online' as const }, { songFeedUrl: 'https://cdn.example/1.xml' }, { artistFeedUrl: 'https://cdn.example/2.xml' }, { songTitle: 'Low Tide' }])(
    'leaves the files alone for %o', change => {
      const draft = complete({ told });
      expect(editDraft(draft, change, new Date('2027-01-01')).changedAt).toBe(draft.changedAt);
    });
  it('leaves the files alone when the size could not be read: they hold the same guess', () => {
    const draft = complete({ told, fileSize: '' });
    expect(editDraft(draft, { fileSize: UNREAD_SIZE }, new Date('2027-01-01'))).toEqual({ ...draft, fileSize: UNREAD_SIZE });
    expect(editDraft(draft, { fileSize: '3280000' }, new Date('2027-01-01')).changedAt).not.toBe(draft.changedAt);
  });
  it('forgets the announcement of a feed whose address changes', () => {
    expect(editDraft(complete({ told, place: 'later' }), { songFeedUrl: 'https://cdn.example/9.xml' }).told).toEqual({ song: 'no', artist: 'unsure' });
  });
});

describe('stepProblems', () => {
  it('has none for complete answers', () => {
    const draft = complete({ lightningAddress: 'band@wallet.example', sharers: [sharer()] });
    for (const step of ['need', 'you', 'song', 'support', 'check'] as const) expect(stepProblems(draft, step)).toEqual([]);
  });
  it('names each empty answer that is needed', () => {
    const draft = createStartDraft('en');
    expect(fields(draft, 'you')).toEqual(['artistName']);
    expect(fields(draft, 'song')).toEqual(['songTitle', 'mp3Url', 'coverUrl', 'songText']);
    expect(fields(draft, 'support')).toEqual([]);
    expect(fields(draft, 'check')).toEqual(['place']);
    expect(fields(complete({ place: 'folder', folderUrl: ' ' }), 'check')).toEqual(['folderUrl']);
    expect(fields(complete({ duration: '' }), 'song')).toEqual(['duration']);
    expect(fields(complete({ duration: '0:00' }), 'song')).toEqual(['duration']);
    expect(fields(complete({ place: 'later' }), 'online')).toEqual(['songFeedUrl', 'artistFeedUrl']);
  });
  it.each(['3.25', '3,25', '3m25s', '3 min 25', '3:', '3', 'x', '3:5', '3:75', '0:00'])('refuses %s as a length: it could mean 3 seconds', duration =>
    expect(fields(complete({ duration }), 'song')).toEqual(['duration']));
  it.each(['3:25', ' 03:25 ', '00:03:25', '1:03:25', '75:00'])('takes %s as a length', duration =>
    expect(fields(complete({ duration }), 'song')).toEqual([]));
  it('refuses an address with a password in it: the files are public', () => {
    expect(fields(complete({ mp3Url: 'https://me:secret@band.example/song.mp3' }), 'song')).toEqual(['mp3Url']);
  });
  it.each(['https://band.example/my song.mp3', 'band.example/song.mp3', 'C:\\music\\song.mp3', 'ftp://band.example/song.mp3', 'https://'])(
    'refuses the address %s', mp3Url => expect(fields(complete({ mp3Url }), 'song')).toEqual(['mp3Url']));
  it('refuses a file or an odd address as the folder', () => {
    expect(fields(complete({ folderUrl: 'https://band.example/music/feed.xml' }), 'check')).toEqual(['folderUrl']);
    expect(fields(complete({ folderUrl: "https://band.example/mia's" }), 'check')).toEqual(['folderUrl']);
    expect(fields(complete({ folderUrl: 'https://band.example/music?x=1' }), 'check')).toEqual(['folderUrl']);
  });
  it('refuses one address for both files', () => {
    const url = 'https://cdn.example/1.xml';
    expect(fields(complete({ place: 'later', songFeedUrl: url, artistFeedUrl: url }), 'online')).toEqual(['artistFeedUrl']);
  });
  it('checks each person who gets a share', () => {
    const problems = (change: Parameters<typeof sharer>[0]) =>
      fields(complete({ lightningAddress: 'band@wallet.example', sharers: [sharer(change)] }), 'support');
    expect(problems({ name: ' ' })).toEqual(['sharer-s1-name']);
    expect(problems({ address: 'mia' })).toEqual(['sharer-s1-address']);
    expect(problems({ address: 'BAND@wallet.example' })).toEqual(['sharer-s1-address']);
    expect(problems({ address: 'podcastindex@getalby.com' })).toEqual(['sharer-s1-address']);
    for (const percent of ['', '0', '1.5', '-3', '1e1', '0x10', '98']) expect(problems({ percent })).toEqual(['sharer-s1-percent']);
    for (const percent of ['97', '20%', ' 20 % ']) expect(problems({ percent })).toEqual([]);
  });
  it('takes no notice of a row that is still empty', () => {
    const draft = complete({ lightningAddress: 'band@wallet.example', sharers: [sharer({ name: '', address: ' ', percent: '' })] });
    expect(fields(draft, 'support')).toEqual([]);
    expect(buildStartFeeds(draft).album.value.recipients).toHaveLength(3);
  });
  it('refuses one person twice, and shares that leave the artist nothing', () => {
    const draft = complete({ lightningAddress: 'band@wallet.example', sharers: [sharer({ percent: '50' }), sharer({ id: 's2', percent: '20' })] });
    expect(fields(draft, 'support')).toEqual(['sharer-s2-address']);
    const over = { ...draft, sharers: [sharer({ percent: '50' }), sharer({ id: 's2', address: 'jo@wallet.example', percent: '50' })] };
    expect(fields(over, 'support')).toEqual(['sharer-s2-percent']);
    expect(artistShare(over)).toBe(-2);
  });
  it('does not lose the people when the artist takes out their own address', () => {
    expect(fields(complete({ sharers: [sharer()] }), 'support')).toEqual(['lightningAddress']);
  });
  it.each(['lnbc1xyz', 'lightning:you@wallet.example'])('refuses %s as a Lightning address', lightningAddress => {
    expect(fields(complete({ lightningAddress }), 'support')).toEqual(['lightningAddress']);
  });
});

describe('startNotes', () => {
  it('has none for a complete draft', () => expect(startNotes(complete())).toEqual([]));
  it('names a guessed size, an http address and a missing website', () => {
    expect(startNotes(complete({ fileSize: '', website: '', coverUrl: 'http://band.example/low-tide.jpg' }))).toHaveLength(3);
  });
});

describe('furthestStep', () => {
  it('is the first page with a problem', () => {
    expect(furthestStep(createStartDraft('en'))).toBe('you');
    expect(furthestStep(complete({ songText: '' }))).toBe('song');
    expect(furthestStep(complete({ place: '' }))).toBe('check');
    expect(furthestStep(complete())).toBe('online');
  });
});

describe('readStartDraft', () => {
  const stored = (change: object) => JSON.parse(JSON.stringify({ ...complete({ sharers: [sharer()] }), ...change }));
  it('gives a stored draft back', () => {
    const draft = complete({ sharers: [sharer()], told: { song: 'yes', artist: 'unsure' } });
    expect(readStartDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  });
  it.each([null, 'x', 7, [], {}])('reads %o as no draft', value => expect(readStartDraft(value)).toBeNull());
  it.each([{ version: 2 }, { songFeedGuid: '' }, { trackGuid: 5 }, { publishedAt: 'soon' }])('reads a draft with %o as no draft', change =>
    expect(readStartDraft(stored(change))).toBeNull());
  it('reads a field of the wrong type as empty, and drops a damaged person', () => {
    const draft = readStartDraft(stored({ songTitle: null, explicit: 'yes', step: 'moon', place: 4, told: null, sharers: [null, 'x', { name: 3 }, sharer()] }));
    expect(draft).toMatchObject({ songTitle: '', explicit: false, step: 'need', place: '', told: { song: 'no', artist: 'no' } });
    expect(draft?.sharers).toEqual([sharer()]);
  });
});
