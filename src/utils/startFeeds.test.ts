import { describe, expect, it } from 'vitest';
import { getSaveBlockers, getShouldFixIssues, type FeedSnapshot } from './feedChecks';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';
import {
  artistShare, buildStartFeeds, createStartDraft, editDraft, furthestStep, ownAddress, readStartDraft,
  createStartSong, releaseSongs, startFeedUrls, startFileNames, startNotes, startShares, stepProblems, takenFiles, UNREAD_SIZE, withSong,
  type StartDraft, type StartSong
} from './startFeeds';

const START = new Date('2026-12-21T10:00:00.400Z');

const sharer = (change: Partial<StartDraft['sharers'][number]> = {}) =>
  ({ id: 's1', name: 'Mia', address: 'mia@wallet.example', percent: '20', ...change });

const lowTide = (change: Partial<StartSong> = {}): StartSong => ({
  ...createStartSong(),
  title: 'Low Tide', mp3Url: 'https://band.example/music/low-tide.mp3', duration: '00:03:25', fileSize: '3280000',
  ...change
});

const complete = ({ song, ...change }: Partial<StartDraft> & { song?: Partial<StartSong> } = {}): StartDraft => ({
  ...createStartDraft('en-US', START),
  kind: 'song',
  artistName: 'The Paper Lanterns',
  website: 'https://band.example',
  songs: [lowTide(song)],
  coverUrl: 'https://band.example/music/low-tide.jpg',
  releaseText: 'A song about the sea.',
  place: 'folder',
  folderUrl: 'https://band.example/music',
  ...change
});

const highTide = (change: Partial<StartSong> = {}) =>
  lowTide({ title: 'High Tide', mp3Url: 'https://band.example/music/high-tide.mp3', duration: '2:10', fileSize: '2000000', ...change });
const album = (change: Partial<StartDraft> = {}) =>
  complete({ kind: 'album', albumTitle: 'Harbor Songs', releaseText: 'Songs from a harbor.', songs: [lowTide(), highTide()], ...change });
const editSong = (draft: StartDraft, change: Partial<StartSong>, now?: Date) => editDraft(draft, withSong(draft, draft.songs[0].guid, change), now);

const fields = (draft: StartDraft, step: Parameters<typeof stepProblems>[1]) => stepProblems(draft, step).map(p => p.field);
/** The fields of page 3, without the id of their song. */
const names = (draft: StartDraft) => fields(draft, 'music').map(field => field.replace(/^song-[0-9a-f-]{36}-/, ''));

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
    const album = parseRssFeed(buildStartFeeds(complete({ song: { explicit: true }, supportUrl: 'https://patreon.com/lanterns' })).releaseXml);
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
    const { releaseXml, artistXml } = buildStartFeeds(draft);
    const song = parseRssFeed(releaseXml);
    const artist = parsePublisherRssFeed(artistXml);
    expect(song.publisher).toMatchObject({ feedGuid: draft.artistFeedGuid, feedUrl: 'https://band.example/music/artist-page.xml' });
    expect(artist.podcastGuid).toBe(draft.artistFeedGuid);
    expect(artist.sourceUrl).toBe('https://band.example/music/artist-page.xml');
    expect(artist.remoteItems).toEqual([expect.objectContaining({
      feedGuid: draft.releaseFeedGuid, feedUrl: 'https://band.example/music/low_tide.xml', title: 'Low Tide', medium: 'music'
    })]);
  });

  it('links both feeds by GUID only when the address comes after the upload', () => {
    // An address typed on page 6 must not reach the files: they are online already.
    const draft = complete({ place: 'later', releaseFeedUrl: 'https://cdn.example/1.xml', artistFeedUrl: 'https://cdn.example/2.xml' });
    const { releaseXml, artistXml } = buildStartFeeds(draft);
    expect(parseRssFeed(releaseXml).publisher?.feedGuid).toBe(draft.artistFeedGuid);
    expect(parsePublisherRssFeed(artistXml).remoteItems[0].feedGuid).toBe(draft.releaseFeedGuid);
    expect(releaseXml + artistXml).not.toContain('feedUrl=');
    expect(releaseXml + artistXml).not.toContain('cdn.example');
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
    const { releaseXml, artistXml } = buildStartFeeds(complete());
    expect(releaseXml + artistXml).not.toContain('podcast:value');
  });

  it('gives the same files each time', () => {
    const draft = complete({ lightningAddress: 'band@wallet.example' });
    const [first, second] = [buildStartFeeds(draft), buildStartFeeds(draft)];
    expect(second.releaseXml).toBe(first.releaseXml);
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
    const track = buildStartFeeds(complete({ song: { fileSize: '' } })).album.tracks[0];
    expect(track).toMatchObject({ enclosureLength: String(205 * 16000), enclosureLengthGuess: true });
    expect(buildStartFeeds(complete({ song: { fileSize: UNREAD_SIZE } })).album.tracks[0]).toMatchObject({ enclosureLength: String(205 * 16000), enclosureLengthGuess: true });
  });

  it('writes a typed length in full', () => {
    expect(buildStartFeeds(complete({ song: { duration: '3:25' } })).releaseXml).toContain('<itunes:duration>00:03:25</itunes:duration>');
  });

  it('links to the release in the Podcast Index when there is no website, also with a support link', () => {
    for (const supportUrl of ['', 'https://patreon.com/lanterns']) {
      const draft = complete({ website: '', supportUrl });
      const { album, publisher, releaseXml, artistXml } = buildStartFeeds(draft);
      const page = `https://podcastindex.org/podcast/${draft.releaseFeedGuid}`;
      expect(draft.releaseFeedGuid).not.toBe('');
      expect([album.link, publisher.link]).toEqual([page, page]);
      for (const xml of [releaseXml, artistXml]) expect(xml).toContain(`<link>${page}</link>`);
      expect(album.funding.map(({ url }) => url)).toEqual(supportUrl ? [supportUrl] : []);
    }
    expect(buildStartFeeds(complete()).album.link).toBe('https://band.example');
  });
});

describe('an album', () => {
  const tracksOf = (draft: StartDraft) => parseRssFeed(buildStartFeeds(draft).releaseXml).tracks;

  it('is one feed with its songs in order, and one row on the artist page', () => {
    const draft = album();
    const { releaseXml, artistXml } = buildStartFeeds(draft);
    const online = parseRssFeed(releaseXml);
    expect(online).toMatchObject({ title: 'Harbor Songs', description: 'Songs from a harbor.', podcastGuid: draft.releaseFeedGuid, medium: 'music' });
    expect(online.tracks.map(t => [t.trackNumber, t.title, t.guid, t.duration, t.enclosureLength, t.enclosureUrl])).toEqual([
      [1, 'Low Tide', draft.songs[0].guid, '00:03:25', '3280000', 'https://band.example/music/low-tide.mp3'],
      [2, 'High Tide', draft.songs[1].guid, '00:02:10', '2000000', 'https://band.example/music/high-tide.mp3']
    ]);
    expect(parsePublisherRssFeed(artistXml).remoteItems).toEqual([expect.objectContaining({
      feedGuid: draft.releaseFeedGuid, title: 'Harbor Songs', feedUrl: 'https://band.example/music/harbor_songs.xml'
    })]);
  });
  it('leaves the editor nothing to say, also with own covers and own shares', () => {
    const { album: feed, publisher } = buildStartFeeds(album({
      lightningAddress: 'band@wallet.example', sharers: [sharer()],
      songs: [lowTide({ coverUrl: 'https://band.example/music/one.jpg', sharers: [] }), highTide({ sharers: [sharer({ percent: '50' })] }), lowTide({ title: 'Ebb', mp3Url: 'https://band.example/music/ebb.mp3' })]
    }));
    for (const snapshot of [{ feedType: 'album', album: feed, publisherFeed: null }, { feedType: 'publisher', album: feed, publisherFeed: publisher }] as FeedSnapshot[]) {
      expect(getSaveBlockers(snapshot, 'hostedCreate')).toEqual([]);
      expect(getShouldFixIssues(snapshot)).toEqual([]);
    }
  });
  it('gives a song its own cover, and the others the cover of the album', () => {
    const tracks = buildStartFeeds(album({ songs: [lowTide(), highTide({ coverUrl: 'https://band.example/music/high.jpg' })] })).album.tracks;
    expect(tracks.map(t => t.trackArtUrl)).toEqual(['', 'https://band.example/music/high.jpg']);
  });
  it('pays the people of the song when it has its own shares, else those of the album', () => {
    const [first, second, third] = tracksOf(album({
      lightningAddress: 'band@wallet.example', sharers: [sharer()],
      songs: [lowTide(), highTide({ sharers: [sharer({ id: 's9', name: 'Jo', address: 'jo@wallet.example', percent: '40' })] }), lowTide({ title: 'Ebb', mp3Url: 'https://band.example/music/ebb.mp3', sharers: [] })]
    }));
    const splits = (track: typeof first) => track.value?.recipients.map(r => [r.address, r.split]);
    const support = [1, 1];
    expect(first.overrideValue).toBe(false);
    expect(splits(second)?.slice(0, 2)).toEqual([['band@wallet.example', 58], ['jo@wallet.example', 40]]);
    expect(splits(second)?.slice(2).map(([, split]) => split)).toEqual(support);
    expect(splits(third)?.map(([, split]) => split)).toEqual([98, ...support]);
  });
  it('writes no payment for a song when the artist has no address', () => {
    expect(buildStartFeeds(album({ songs: [lowTide({ sharers: [] }), highTide()] })).releaseXml).not.toContain('podcast:value');
  });
  it('is explicit when one song is, and marks only that song', () => {
    const { album: feed, publisher } = buildStartFeeds(album({ songs: [lowTide(), highTide({ explicit: true })] }));
    expect([feed.explicit, publisher.explicit, ...feed.tracks.map(t => t.explicit)]).toEqual([true, true, false, true]);
  });
  it('takes no notice of a song that is still empty, but asks for one song', () => {
    const draft = album({ songs: [lowTide(), createStartSong(), highTide()] });
    expect(names(draft)).toEqual([]);
    expect(tracksOf(draft).map(t => [t.trackNumber, t.title])).toEqual([[1, 'Low Tide'], [2, 'High Tide']]);
    expect(names(album({ songs: [createStartSong(), createStartSong()] }))).toEqual(['title', 'mp3Url']);
  });
  it('refuses one MP3 for two songs', () => {
    const draft = album({ songs: [lowTide(), highTide({ mp3Url: ' https://band.example/music/low-tide.mp3' })] });
    expect(stepProblems(draft, 'music')).toEqual([{ field: `song-${draft.songs[1].guid}-mp3Url`, message: expect.stringContaining('Low Tide') }]);
  });
  it('checks the cover and the people of each song', () => {
    const draft = album({ lightningAddress: 'band@wallet.example', songs: [lowTide({ coverUrl: 'cover.jpg' }), highTide({ sharers: [sharer({ percent: '98' })] })] });
    expect(names(draft)).toEqual(['coverUrl']);
    expect(fields(draft, 'support')).toEqual(['sharer-s1-percent']);
    expect(fields({ ...draft, lightningAddress: '' }, 'support')).toContain('lightningAddress');
  });
  it('becomes one song without the extras of the album when the artist changes the choice', () => {
    const draft = album({ kind: 'song', lightningAddress: 'band@wallet.example', songs: [lowTide({ coverUrl: 'x', sharers: [sharer({ percent: '' })] }), highTide()] });
    expect(releaseSongs(draft)).toHaveLength(1);
    expect(stepProblems(draft, 'music')).toEqual([]);
    expect(stepProblems(draft, 'support')).toEqual([]);
    expect(buildStartFeeds(draft).album).toMatchObject({ title: 'Low Tide', tracks: [{ trackArtUrl: '', overrideValue: false }] });
  });
  it('dates the files again when the songs change places, and not for an empty song', () => {
    const draft = album();
    const later = new Date('2027-01-01');
    expect(editDraft(draft, { songs: [...draft.songs].reverse() }, later).changedAt).not.toBe(draft.changedAt);
    expect(editDraft(draft, { songs: [...draft.songs, createStartSong()] }, later).changedAt).toBe(draft.changedAt);
  });
  it('comes back from storage', () => {
    const draft = album({ songs: [lowTide({ sharers: [sharer()] }), highTide({ coverUrl: 'https://band.example/h.jpg' })] });
    expect(readStartDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  });
});

describe('a pasted address', () => {
  it('loses the invisible characters that come with a copy from a web page', () => {
    const draft = complete({ lightningAddress: '\u200bband@wallet.example\u2060', sharers: [sharer({ address: 'mia\u200b@wallet.example\ufeff' })] });
    expect(stepProblems(draft, 'support')).toEqual([]);
    expect(buildStartFeeds(draft).album.value.recipients.slice(0, 2).map(r => r.address)).toEqual(['band@wallet.example', 'mia@wallet.example']);
    expect(startShares(draft.sharers)[0].address).toBe('mia@wallet.example');
  });
  it.each(['\u200b', ' \u2060 '])('is no address when only invisible characters are left (%j): no payment is written', lightningAddress => {
    const draft = album({ lightningAddress, songs: [lowTide({ sharers: [] }), highTide()] });
    expect(ownAddress(draft)).toBe('');
    expect(stepProblems(draft, 'support')).toEqual([]);
    const { releaseXml, artistXml } = buildStartFeeds(draft);
    expect(releaseXml + artistXml).not.toContain('podcast:value');
    expect(fields({ ...draft, sharers: [sharer()] }, 'support')).toEqual(['lightningAddress']);
  });
  it.each(['https://band.example/music?', 'https://band.example/music#', 'https://band.example/music/?a=1'])('is no folder with a bare ? or # in it: %s', folderUrl =>
    expect(fields(complete({ folderUrl }), 'check')).toEqual(['folderUrl']));
});

describe('withSong', () => {
  it('changes the song with that GUID, wherever it stands now, and nothing when it is gone', () => {
    const draft = album();
    expect(withSong(draft, draft.songs[1].guid, { title: 'Ebb' }).songs?.map(s => s.title)).toEqual(['Low Tide', 'Ebb']);
    expect(withSong(draft, draft.songs[1].guid, song => ({ title: song.title + '!' })).songs?.[1].title).toBe('High Tide!');
    expect(withSong(draft, 'gone', { title: 'Ebb' })).toEqual({});
    expect(withSong(draft, draft.songs[0].guid, () => ({}))).toEqual({});
  });
});

describe('file names and addresses', () => {
  it('puts both files in the folder, with or without a slash at its end', () => {
    const urls = { release: 'https://band.example/music/low_tide.xml', artist: 'https://band.example/music/artist-page.xml' };
    expect(startFeedUrls(complete())).toEqual(urls);
    expect(startFeedUrls(complete({ folderUrl: 'https://band.example/music/' }))).toEqual(urls);
  });
  it('keeps the two names apart', () => {
    expect(startFileNames(complete({ song: { title: 'Artist-page' } }))).toEqual({ release: 'artist-page-music.xml', artist: 'artist-page.xml' });
  });
  it('uses the typed addresses when they come after the upload', () => {
    expect(startFeedUrls(complete({ place: 'later', releaseFeedUrl: 'https://cdn.example/1.xml', artistFeedUrl: '' })))
      .toEqual({ release: 'https://cdn.example/1.xml', artist: '' });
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
    const edited = editSong(taken(), { title: 'High Tide' });
    expect(startFileNames(edited).release).toBe('low_tide.xml');
    expect(startFeedUrls(edited).release).toBe('https://band.example/music/low_tide.xml');
    expect(buildStartFeeds(edited).album).toMatchObject({ title: 'High Tide', sourceFileName: 'low_tide.xml' });
    expect(startFileNames(readStartDraft(JSON.parse(JSON.stringify(edited)))!).release).toBe('low_tide.xml');
  });
  it('follows the title until then', () => {
    expect(startFileNames(editSong(complete(), { title: 'High Tide' })).release).toBe('high_tide.xml');
  });
  it('does not date the files, and a size that arrives later finds its place taken', () => {
    const draft = complete({ told: { release: 'yes', artist: 'yes' }, song: { fileSize: '' } });
    expect(editDraft(draft, takenFiles(draft), new Date('2027-01-01'))).toEqual({ ...draft, releaseFile: 'low_tide.xml', songs: [{ ...draft.songs[0], fileSize: UNREAD_SIZE }] });
    expect(taken().songs[0].fileSize).toBe('3280000');
  });
});

describe('editDraft', () => {
  const told = { release: 'yes', artist: 'unsure' } as const;
  it('dates the files again and forgets the announcement when an answer changes', () => {
    const draft = complete({ told });
    const edited = editSong(draft, { title: 'High Tide' }, new Date('2026-12-22T08:30:15.900Z'));
    expect(edited.changedAt).toBe('Tue, 22 Dec 2026 08:30:15 GMT');
    expect(edited.told).toEqual({ release: 'no', artist: 'no' });
    expect(edited.publishedAt).toBe(draft.publishedAt);
    expect(edited.songs[0].guid).toBe(draft.songs[0].guid);
  });
  it.each([{ step: 'online' as const }, { releaseFeedUrl: 'https://cdn.example/1.xml' }, { artistFeedUrl: 'https://cdn.example/2.xml' }, { kind: 'song' as const }, { artistName: ' The Paper Lanterns ' }])(
    'leaves the files alone for %o', change => {
      const draft = complete({ told });
      expect(editDraft(draft, change, new Date('2027-01-01')).changedAt).toBe(draft.changedAt);
    });
  it('leaves the files alone when the size could not be read: they hold the same guess', () => {
    const draft = complete({ told, song: { fileSize: '' } });
    expect(editSong(draft, { fileSize: UNREAD_SIZE }, new Date('2027-01-01'))).toEqual({ ...draft, songs: [{ ...draft.songs[0], fileSize: UNREAD_SIZE }] });
    expect(editSong(draft, { fileSize: '3300000' }, new Date('2027-01-01')).changedAt).not.toBe(draft.changedAt);
  });
  it('forgets the announcement of a feed whose address changes', () => {
    expect(editDraft(complete({ told, place: 'later' }), { releaseFeedUrl: 'https://cdn.example/9.xml' }).told).toEqual({ release: 'no', artist: 'unsure' });
  });
});

describe('stepProblems', () => {
  it('has none for complete answers', () => {
    const draft = complete({ lightningAddress: 'band@wallet.example', sharers: [sharer()] });
    for (const step of ['need', 'you', 'music', 'support', 'check'] as const) expect(stepProblems(draft, step)).toEqual([]);
  });
  it('names each empty answer that is needed', () => {
    const draft = createStartDraft('en');
    expect(fields(draft, 'you')).toEqual(['artistName']);
    expect(fields(draft, 'music')).toEqual(['kind']);
    expect(names({ ...draft, kind: 'song' })).toEqual(['title', 'mp3Url', 'coverUrl', 'releaseText']);
    expect(names({ ...draft, kind: 'album' })).toEqual(['albumTitle', 'coverUrl', 'releaseText', 'title', 'mp3Url']);
    expect(fields(draft, 'support')).toEqual([]);
    expect(fields(draft, 'check')).toEqual(['place']);
    expect(fields(complete({ place: 'folder', folderUrl: ' ' }), 'check')).toEqual(['folderUrl']);
    expect(names(complete({ song: { duration: '' } }))).toEqual(['duration']);
    expect(names(complete({ song: { duration: '0:00' } }))).toEqual(['duration']);
    expect(fields(complete({ place: 'later' }), 'online')).toEqual(['releaseFeedUrl', 'artistFeedUrl']);
  });
  it.each(['3.25', '3,25', '3m25s', '3 min 25', '3:', '3', 'x', '3:5', '3:75', '0:00'])('refuses %s as a length: it could mean 3 seconds', duration =>
    expect(names(complete({ song: { duration } }))).toEqual(['duration']));
  it.each(['3:25', ' 03:25 ', '00:03:25', '1:03:25', '75:00'])('takes %s as a length', duration =>
    expect(names(complete({ song: { duration } }))).toEqual([]));
  it('refuses an address with a password in it: the files are public', () => {
    expect(names(complete({ song: { mp3Url: 'https://me:secret@band.example/song.mp3' } }))).toEqual(['mp3Url']);
  });
  it.each(['https://band.example/my song.mp3', 'band.example/song.mp3', 'C:\\music\\song.mp3', 'ftp://band.example/song.mp3', 'https://'])(
    'refuses the address %s', mp3Url => expect(names(complete({ song: { mp3Url } }))).toEqual(['mp3Url']));
  it('refuses a file or an odd address as the folder', () => {
    expect(fields(complete({ folderUrl: 'https://band.example/music/feed.xml' }), 'check')).toEqual(['folderUrl']);
    expect(fields(complete({ folderUrl: "https://band.example/mia's" }), 'check')).toEqual(['folderUrl']);
    expect(fields(complete({ folderUrl: 'https://band.example/music?x=1' }), 'check')).toEqual(['folderUrl']);
  });
  it('refuses one address for both files', () => {
    const url = 'https://cdn.example/1.xml';
    expect(fields(complete({ place: 'later', releaseFeedUrl: url, artistFeedUrl: url }), 'online')).toEqual(['artistFeedUrl']);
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
    expect(artistShare(over.sharers)).toBe(-2);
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
  it('names a guessed size and an http address', () => {
    expect(startNotes(complete({ song: { fileSize: '' }, website: '', coverUrl: 'http://band.example/low-tide.jpg' }))).toHaveLength(2);
  });
});

describe('furthestStep', () => {
  it('is the first page with a problem', () => {
    expect(furthestStep(createStartDraft('en'))).toBe('you');
    expect(furthestStep(complete({ releaseText: '' }))).toBe('music');
    expect(furthestStep(complete({ place: '' }))).toBe('check');
    expect(furthestStep(complete())).toBe('online');
  });
});

describe('readStartDraft', () => {
  const stored = (change: object) => JSON.parse(JSON.stringify({ ...complete({ sharers: [sharer()] }), ...change }));
  it('gives a stored draft back', () => {
    const draft = complete({ sharers: [sharer()], told: { release: 'yes', artist: 'unsure' } });
    expect(readStartDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  });
  it.each([null, 'x', 7, [], {}])('reads %o as no draft', value => expect(readStartDraft(value)).toBeNull());
  it.each([{ version: 1 }, { releaseFeedGuid: '' }, { songs: [] }, { songs: [{ guid: 5 }] }, { songs: 'x' }, { publishedAt: 'soon' }])('reads a draft with %o as no draft', change =>
    expect(readStartDraft(stored(change))).toBeNull());
  it('reads a field of the wrong type as empty, and drops a damaged person', () => {
    const draft = readStartDraft(stored({ songs: [{ ...lowTide(), title: null, explicit: 'yes', sharers: 4 }, null], kind: 7, step: 'moon', place: 4, told: null, sharers: [null, 'x', { name: 3 }, sharer()] }));
    expect(draft).toMatchObject({ kind: '', songs: [{ title: '', mp3Url: 'https://band.example/music/low-tide.mp3', explicit: false, sharers: null }], step: 'need', place: '', told: { release: 'no', artist: 'no' } });
    expect(draft?.sharers).toEqual([sharer()]);
  });
});
