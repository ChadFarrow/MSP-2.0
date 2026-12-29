import { strFromU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canPickFolder, fromFileName, MAX_FILE_BYTES, readFiles, withFound } from './dropFiles';
import { artistChanged, artistPageXml, CATALOG_FILE, changeRelease, isSaved, letGo, newEntry, NO_MUSIC, notHere, readCatalog, sameContent, settle, takeCatalog, withTold, type Catalog, type Music } from './dropCatalog';
import { artistProblems, emptyRelease, isTaken, missingFields, musicFolderUrl, ownSupport, ownSupportProblems, releaseOf, sharedSupport, siteProblem, takeDraft, webAddress, type DropRelease } from './dropRelease';
import { announce, checkOnline, pendingFiles, readStored } from './dropOnline';
import { openFrom, openMusic, openStored, unzip, type Given } from './dropOpen';
import { makeZip, musicFiles } from './dropZip';
import { getSaveBlockers, getShouldFixIssues } from './feedChecks';
import { parsePublisherRssFeed } from './xmlParser';
import { buildStartFeeds, createStartDraft, START_STEPS, stepProblems } from './startFeeds';
import { readFileCheck, type FileCheck, type TellResult } from './startFeedCheck';

const START = new Date('2026-12-22T12:00:00Z');
const LATER = new Date('2026-12-22T13:00:00Z');

/** Silence: 26 ms for each MPEG-1 Layer III frame of 128 kbit/s and 44.1 kHz. `extra` frames make another size. */
function mp3(name: string, extra = 0): File {
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return new File(Array.from({ length: 80 + extra }, () => frame), name, { type: 'audio/mpeg' });
}
function wav(name: string): File {
  const bytes = new Uint8Array(44 + 8000);
  const view = new DataView(bytes.buffer);
  const text = (at: number, word: string) => [...word].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + 8000, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, 'data'); view.setUint32(40, 8000, true);
  return new File([bytes], name, { type: 'audio/mpeg' });
}
const cover = () => ({ id: 'c0ffee00', file: new Blob(['picture'], { type: 'image/png' }), url: 'blob:cover', width: 1400, height: 1400, fromSong: false });
const base = () => createStartDraft('en-US', START);

async function album(change: Partial<DropRelease> = {}): Promise<DropRelease> {
  const found = await readFiles([mp3('02 Slow Train.mp3', 1), mp3('01 First Light.mp3')], []);
  return { ...withFound(emptyRelease(base()), found), artist: 'Nora', title: 'Small Hours', cover: cover(), site: 'nora.example', ...change };
}

// node has no Image and no Audio: a picture never opens, and a song that does not say its length has none.
beforeEach(() => {
  vi.stubGlobal('Image', class { decode = () => Promise.reject(new Error('no picture')); });
  vi.stubGlobal('Audio', class { onerror?: () => void; set src(_: string) { queueMicrotask(() => this.onerror?.()); } });
});
afterEach(() => vi.unstubAllGlobals());

describe('readFiles', () => {
  it('takes only MP3 files, and looks into them: a name can be wrong', async () => {
    const found = await readFiles([wav('a.wav'), wav('b.mp3'), new File(['x'], 'c.FLAC'), mp3('d.mp3')], []);
    expect(found.songs.map(song => song.file.name)).toEqual(['d.mp3']);
    expect(found.notes).toEqual(['Left out: a.wav, c.FLAC, b.mp3. MSP takes songs as MP3 files. Save the songs as MP3, best at 320 kbps, then add them here.']);
  });

  it('takes a file of 100 MB and none above it', async () => {
    const sized = (name: string, size: number) => Object.defineProperty(mp3(name), 'size', { value: size });
    const over = await readFiles([sized('over.mp3', MAX_FILE_BYTES + 1), sized('huge.png', MAX_FILE_BYTES + 1)], []);
    expect(over.songs).toEqual([]);
    expect(over.cover).toBeNull();
    expect(over.notes).toEqual(['Left out: over.mp3, huge.png. A file can be 100 MB at most.']);
    expect((await readFiles([sized('edge.mp3', MAX_FILE_BYTES)], [])).notes.join()).not.toMatch(/100 MB/);
  });

  it('puts the songs in the order of their numbers, and says what it left out', async () => {
    const files = [mp3('10 Ten.mp3', 2), mp3('2 Two.mp3', 3), mp3('01_first_light.mp3'), new File(['x'], 'IMG_0412.HEIC', { type: 'image/heic' }), new File(['x'], '.DS_Store'), new File(['x'], '._01.mp3')];
    const { songs, notes } = await readFiles(files, []);
    expect(songs.map(song => song.title)).toEqual(['First light', 'Two', 'Ten']);
    expect(songs.every(song => song.guessed && song.seconds > 1)).toBe(true);
    expect(notes).toEqual([expect.stringMatching(/^Left out: IMG_0412\.HEIC\. Use MP3 for songs, and JPG or PNG for art\./)]);
  });

  it('takes a song only once', async () => {
    const { songs } = await readFiles([mp3('a.mp3')], []);
    const again = await readFiles([mp3('a.mp3'), mp3('b.mp3', 5)], songs);
    expect(again.songs.map(song => song.file.name)).toEqual(['b.mp3']);
    expect(again.notes).toEqual(['One song was in the list already.']);
  });

  it('knows a title that starts with a number', () => {
    expect(fromFileName('99 Red Balloons.mp3', 3)).toEqual({ no: null, title: '99 Red Balloons' });
    expect(fromFileName('03 - kitchen_radio.mp3', 3)).toEqual({ no: 3, title: 'Kitchen radio' });
  });
});

it.each<[string, number, string, boolean]>([
  ['a Mac', 0, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', true],
  ['a computer with a touch screen', 10, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', true],
  ['an iPhone with iOS 26', 5, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', true],
  ['an iPhone with iOS 18.3', 5, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1', false],
  ['an old iPad', 5, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', false],
  ['Android', 5, 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', true],
  ['an older Android', 5, 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', false],
  ['Firefox for Android', 5, 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0', false]
])('offers a folder only where it works: %s', (_name, touches, agent, can) => expect(canPickFolder(agent, touches)).toBe(can));

describe('the address of the website', () => {
  it.each([
    ['nora.example', 'https://nora.example/music'],
    ['https://nora.example/', 'https://nora.example/music'],
    ['https://nora.example/files/music/', 'https://nora.example/files/music'],
    ['', '']
  ])('%s', (typed, url) => expect(musicFolderUrl(typed)).toBe(url));

  it.each(['', 'nora', 'ftp://nora.example', 'https://nora.example/?page=2', 'https://nora.example/index.html', 'https://me:pw@nora.example', 'my site.example', 'javascript:alert(1)', 'nora.bandcamp.com', 'https://wavlake.com/nora', 'nora.wixsite.com/band'])(
    'refuses "%s"', typed => expect(siteProblem(typed, base())).toBeTruthy());
  it.each(['nora.example', 'notbandcamp.com', 'https://nora.example/files', 'https://nora.example/music'])('takes "%s"', typed => expect(siteProblem(typed, base())).toBeNull());
});

describe('takeDraft', () => {
  it('makes a complete draft that the feed check has nothing against', async () => {
    const draft = takeDraft(await album({ supportUrl: 'https://ko-fi.com/nora', lightning: 'nora@wallet.example' }), base(), LATER);
    expect(START_STEPS.flatMap(step => stepProblems(draft, step))).toEqual([]);
    const { album: feed, publisher, releaseXml, artistXml } = buildStartFeeds(draft);
    for (const snapshot of [{ feedType: 'album', album: feed, publisherFeed: null }, { feedType: 'publisher', album: feed, publisherFeed: publisher }] as const) {
      expect([...getSaveBlockers(snapshot, 'hostedCreate'), ...getShouldFixIssues(snapshot)]).toEqual([]);
    }
    expect(releaseXml).toContain('<podcast:medium>music</podcast:medium>');
    expect(releaseXml).toContain('url="https://nora.example/music/small-hours/01-first-light.mp3"');
    expect(artistXml).toContain('feedUrl="https://nora.example/music/small-hours/small-hours.xml"');
    expect(draft.songs[0].fileSize).toBe(String(417 * 80));
  });

  it('links the feeds to the website of the band, and keeps it', async () => {
    const r = await album({ website: ' nora.example/band ', supportUrl: 'ko-fi.com/nora' });
    const draft = takeDraft(r, base());
    const { album: feed, publisher } = buildStartFeeds(draft);
    expect([feed.link, publisher.link, feed.funding[0].url]).toEqual(['https://nora.example/band', 'https://nora.example/band', 'https://ko-fi.com/nora']);
    expect(releaseOf(draft, r.songs.map(song => song.file), r.cover!, null).website).toBe('https://nora.example/band');
    // Never the domain of the storage: it has files, and no page.
    expect(buildStartFeeds(takeDraft(await album(), base())).album.link).toMatch(/^https:\/\/podcastindex\.org\/podcast\/[0-9a-f-]{36}$/);
  });

  it('takes a web address without https://, and says what is no address', async () => {
    expect(['yourband.com', ' https://a.example/x ', 'http://a.example', 'nora', 'nora@a.example', ''].map(webAddress))
      .toEqual(['https://yourband.com', 'https://a.example/x', 'http://a.example', 'nora', 'nora@a.example', '']);
    const fields = async (change: Partial<DropRelease>) => Object.keys(artistProblems(await album(change), base()));
    expect(await fields({ website: 'yourband.com', supportUrl: 'ko-fi.com/nora' })).toEqual([]);
    expect(await fields({ artist: ' ', website: 'my band', supportUrl: 'nora', lightning: 'nora' })).toEqual(['artist', 'website', 'supportUrl', 'lightningAddress']);
  });

  it('makes a single of one song, whatever album its file names', async () => {
    const two = await album();
    const draft = takeDraft({ ...two, songs: two.songs.slice(0, 1) }, base());
    expect(draft.kind).toBe('song');
    expect(buildStartFeeds(draft).album.title).toBe('First Light');
    expect(draft.releaseText).toBe('First Light by Nora');
  });

  it('keeps the file names and the date at a second download, and dates a change', async () => {
    const r = await album();
    const first = takeDraft(r, base(), START);
    expect(isTaken(first)).toBe(true);
    expect(takeDraft(r, first, LATER)).toEqual(first);
    const second = takeDraft({ ...r, title: 'Long Hours' }, { ...first, told: { release: 'yes', artist: 'yes' } }, LATER);
    expect(second.releaseFile).toBe('small-hours/small-hours.xml');
    expect(second.coverUrl).toBe(first.coverUrl);
    expect(second.changedAt).not.toBe(first.changedAt);
    expect(second.told).toEqual({ release: 'no', artist: 'no' });
  });

  it('keeps the feed of an older release beside its folder, where the apps know it', async () => {
    const r = await album();
    const first = takeDraft(r, base(), START);
    const older = { ...(JSON.parse(JSON.stringify(first).replaceAll('small-hours', 'small_hours')) as typeof first), releaseFile: 'small_hours.xml' };
    const again = takeDraft({ ...r, title: 'Long Hours' }, older, LATER);
    expect([again.releaseFile, again.coverUrl, again.songs.map(song => song.mp3Url)]).toEqual(['small_hours.xml', older.coverUrl, older.songs.map(song => song.mp3Url)]);
    // A new release with the same title must not get the same folder.
    const next = takeDraft(r, base(), LATER, new Set(['small-hours.xml']));
    expect(next.releaseFile).toBe('small-hours-2/small-hours-2.xml');
    expect(next.songs[0].mp3Url).toContain('/music/small-hours-2/');
  });

  it('says what is missing', async () => {
    const r = await album({ artist: ' ', title: '', cover: null });
    expect(missingFields(r)).toEqual(['title', 'cover']);
    expect(missingFields({ ...r, songs: [] })).toEqual(['cover', 'songs']);
    expect(missingFields({ ...r, artist: 'Nora', cover: cover(), songs: [{ ...r.songs[0], title: '' }] })).toEqual([`song-${r.songs[0].id}`]);
  });
});

/** Two releases of one artist, the newest first, as after a download. */
async function catalogOf(...releases: DropRelease[]): Promise<Music> {
  let music = NO_MUSIC;
  for (const r of releases) music = { ...music, entries: [{ base: newEntry(music, 'en').base, r }, ...music.entries] };
  return settle(music, takeCatalog(music, START));
}
const single = async (change: Partial<DropRelease> = {}): Promise<DropRelease> => {
  const { songs } = await readFiles([mp3('Kitchen Radio.mp3', 7)], []);
  return album({ songs, title: '', cover: { ...cover(), id: 'beef0000' }, ...change });
};

describe('the catalog', () => {
  it('has one artist page that lists every release, the newest first', async () => {
    const { last } = await catalogOf(await album(), await single());
    const page = parsePublisherRssFeed(artistPageXml(last!.releases, last!.changedAt));
    expect(page.remoteItems.map(item => [item.title, item.feedUrl])).toEqual([
      ['Kitchen Radio', 'https://nora.example/music/kitchen-radio/kitchen-radio.xml'], ['Small Hours', 'https://nora.example/music/small-hours/small-hours.xml']
    ]);
    expect(page.podcastGuid).toBe(last!.releases[1].artistFeedGuid);
    expect(new Set(last!.releases.map(draft => draft.artistFeedGuid)).size).toBe(1);
  });

  it('gives two releases with one title two files', async () => {
    const r = await album();
    const { last } = await catalogOf(r, { ...r, cover: { ...cover(), id: 'aa' } });
    expect(last!.releases.map(draft => draft.releaseFile)).toEqual(['small-hours/small-hours.xml', 'small-hours-2/small-hours-2.xml']);
    expect(last!.releases[1].songs[0].mp3Url).toContain('/music/small-hours-2/');
  });

  it('dates and announces only what changed', async () => {
    const before = await catalogOf(await album(), await single());
    const told = settle(before, withTold(before.last!, Object.fromEntries(pendingFiles(before.last!).map(({ url }) => [url, 'yes' as const]))));
    expect(pendingFiles(told.last!)).toEqual([]);
    expect(sameContent(takeCatalog(told, LATER), told.last)).toBe(true);
    expect(takeCatalog(told, LATER)).toEqual(told.last);

    const guid = told.entries[1].base.releaseFeedGuid;
    const about = takeCatalog({ ...told, entries: changeRelease(told.entries, guid, { about: 'Late songs.' }) }, LATER);
    expect(about.releases.map(draft => draft.told.release)).toEqual(['yes', 'no']);
    expect(about.told).toBe('yes');
    const renamed = takeCatalog({ ...told, entries: changeRelease(told.entries, guid, { artist: 'Nora P.' }) }, LATER);
    expect(renamed.releases.map(draft => draft.artistName)).toEqual(['Nora P.', 'Nora P.']);
    expect([renamed.told, ...renamed.releases.map(draft => draft.told.release)]).toEqual(['no', 'no', 'no']);
    const fewer = takeCatalog({ ...told, entries: told.entries.slice(0, 1) }, LATER);
    expect([fewer.told, fewer.releases[0].told.release]).toEqual(['no', 'yes']);
    expect(pendingFiles(fewer).map(({ kind }) => kind)).toEqual(['artist']);
  });

  it('keeps the file name of a song that moved or got another title, and never gives it to a new one', async () => {
    const { entries: [{ base: old, r }] } = await catalogOf(await album());
    const other = (await readFiles([mp3('x.mp3', 20)], [])).songs[0];
    const next = takeDraft({ ...r, songs: [{ ...other, title: 'First Light' }, r.songs[1], { ...r.songs[0], title: 'Dawn' }] }, old, LATER);
    expect(next.songs.map(song => song.mp3Url.split('/').pop())).toEqual(['01-first-light-2.mp3', '02-slow-train.mp3', '01-first-light.mp3']);
  });

  it('knows what an upload from here would take off the artist page', async () => {
    const both = await catalogOf(await album(), await single());
    const one: Music = { ...both, entries: both.entries.slice(0, 1) };
    expect(notHere(both.last, both)).toEqual([]);
    expect(notHere(null, NO_MUSIC)).toEqual([]);
    // Taken out here, by the artist.
    expect(notHere(both.last, one)).toEqual([]);
    // Another computer.
    expect(notHere(both.last, { ...one, last: null })).toEqual(['Small Hours']);
    expect(notHere(both.last, NO_MUSIC)).toEqual(['Kitchen Radio', 'Small Hours']);
  });

  it('reads its list in the storage, and does not take silence for an empty storage', async () => {
    const { last } = await catalogOf(await album());
    const serve = (body: BodyInit | null, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
    serve(JSON.stringify(last));
    expect(await readStored('https://nora.example')).toEqual(last);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://nora.example/msp/msp-catalog.json');
    serve(null, 404);
    expect(await readStored('https://nora.example')).toBeNull();
    serve(null, 500);
    await expect(readStored('https://nora.example')).rejects.toThrow();
  });

  it('gives another picture another address', async () => {
    const { entries: [{ base: old, r }] } = await catalogOf(await album());
    expect(takeDraft({ ...r, cover: { ...cover(), id: 'other' } }, old, LATER).coverUrl).toBe('https://nora.example/music/small-hours/art-other.png');
  });
});

describe('the ZIP', () => {
  const pictures = () => vi.stubGlobal('Image', class { naturalWidth = 1400; naturalHeight = 1400; decode = () => Promise.resolve(); });
  const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
  const zipped = async (music: Music) => (await makeZip(music.entries, music.last!)).blob;

  it('holds the music in one folder, with every file at its address and nothing of MSP', async () => {
    const music = await catalogOf(await album(), await single());
    const files = unzipSync(await bytesOf(await zipped(music)));
    expect(Object.keys(files).filter(path => !path.startsWith('music/'))).toEqual([`msp/${CATALOG_FILE}`]);
    expect(Object.keys(files).filter(path => path.startsWith('music/')).map(path => `https://nora.example/${path}`).sort()).toEqual(pendingFiles(music.last!).map(({ url }) => url).sort());
    expect(files['music/small-hours/02-slow-train.mp3']).toEqual(await bytesOf(music.entries[1].r.songs[1].file as File));
    expect(strFromU8(files['music/artist-page.xml'])).toBe(artistPageXml(music.last!.releases, music.last!.changedAt));
  });

  it.each(['the ZIP', 'the folder', 'the folder, chosen itself', 'an older copy, with the list in the music folder', 'a ZIP that a computer packed again'])('opens again from %s, with nothing changed', async from => {
    pictures();
    const music = await catalogOf(await album({ title: 'Vol. 2: Où?', about: 'Late.', supportUrl: 'https://ko-fi.com/nora' }), await single({ about: '' }));
    const zip = await zipped(music);
    const plain = unzipSync(await bytesOf(zip));
    const given: Given[] = from === 'the ZIP' ? await unzip(zip)
      : from === 'the folder' ? Object.entries(plain).map(([path, bytes]) => ({ path: `/nora-music/${path}`, file: new File([new Uint8Array(bytes)], path.split('/').pop()!) }))
        : from !== 'a ZIP that a computer packed again' ? Object.entries(plain).map(([path, bytes]) => ({ path: from.startsWith('an older') ? path.replace(/^msp\//, 'music/') : path, file: new File([new Uint8Array(bytes)], path.split('/').pop()!) }))
        : await unzip(new Blob([new Uint8Array(zipSync({ ...plain, '__MACOSX/music/._cover.png': new Uint8Array(3) }, { level: 6 }))]));
    const opened = await openMusic(given);
    if (!opened || !('music' in opened)) throw new Error(JSON.stringify(opened));
    expect(opened.music.last).toEqual(music.last);
    expect(takeCatalog(opened.music, LATER)).toEqual(music.last);
    expect(opened.music.entries.map(({ r }) => r.about)).toEqual(music.entries.map(({ r }) => r.about));
    expect(await bytesOf(opened.music.entries[1].r.songs[0].file as File)).toEqual(await bytesOf(music.entries[1].r.songs[0].file as File));
    expect((opened.music.entries[0].r.songs[0].file as File).type).toBe('audio/mpeg');
  });

  it('has the photo and the text of the artist one time, for all releases', async () => {
    pictures();
    const old = await catalogOf(await album(), await single());
    const told = settle(old, withTold(old.last!, Object.fromEntries(pendingFiles(old.last!).map(({ url }) => [url, 'yes' as const]))));
    expect(pendingFiles(takeCatalog(told, LATER))).toEqual([]);
    expect(artistPageXml(old.last!.releases, old.last!.changedAt)).toContain('Music by Nora');

    const photo = { ...cover(), id: 'fade0000', file: new Blob(['a face'], { type: 'image/jpeg' }) };
    const music: Music = { ...told, entries: changeRelease(told.entries, told.entries[1].base.releaseFeedGuid, { photo, artistText: ' Two sisters & a piano. ' }) };
    const now = takeCatalog(music, LATER);
    const address = 'https://nora.example/music/artist-photo-fade0000.jpg';
    // The albums did not change: the apps are told only of the artist page.
    expect(pendingFiles(now).map(({ url }) => url)).toEqual([address, 'https://nora.example/music/artist-page.xml']);
    expect(now.releases.map(({ changedAt }) => changedAt)).toEqual(told.last!.releases.map(({ changedAt }) => changedAt));
    expect([artistChanged(now, told.last), artistChanged(told.last!, told.last), artistChanged(now, null)]).toEqual([true, false, false]);
    const xml = artistPageXml(now.releases, now.changedAt);
    expect(xml).toContain(`<itunes:image href="${address}"`);
    expect(xml).toContain('Two sisters &amp; a piano.');

    const zip = await zipped(settle(music, now));
    expect(Object.keys(unzipSync(await bytesOf(zip))).filter(path => path.includes('artist-photo'))).toEqual(['music/artist-photo-fade0000.jpg']);
    const opened = await openMusic(await unzip(zip)) as { music: Music };
    expect(takeCatalog(opened.music, LATER)).toEqual(now);
    expect(opened.music.entries.map(({ r }) => [r.photo!.id, r.artistText])).toEqual([['fade0000', 'Two sisters & a piano.'], ['fade0000', 'Two sisters & a piano.']]);
    expect(newEntry(opened.music, 'en').r).toMatchObject({ artistText: 'Two sisters & a piano.', photo: { id: 'fade0000' } });
    expect(await openMusic((await unzip(zip)).filter(({ path }) => !path.includes('artist-photo')))).toEqual({ problem: expect.stringContaining('artist-photo-fade0000.jpg') });
    for (const photoUrl of ['https://evil.example/a.jpg', 'https://nora.example/music/../a.jpg', 'https://nora.example/music/x/a.jpg']) {
      expect(readCatalog({ ...now, releases: now.releases.map(draft => ({ ...draft, photoUrl })) })).toBeNull();
    }
  });

  it('is a copy to open again when there is no website yet, without feeds', async () => {
    pictures();
    const music = await catalogOf(await album({ site: '' }));
    const zip = await zipped(music);
    expect(Object.keys(unzipSync(await bytesOf(zip))).some(path => path.endsWith('.xml'))).toBe(false);
    const opened = await openMusic(await unzip(zip));
    expect(opened).toMatchObject({ music: { last: music.last } });
  });

  it('says what is missing, and opens nothing', async () => {
    pictures();
    const files = await unzip(await zipped(await catalogOf(await album())));
    expect(await openMusic(files.filter(({ path }) => !path.includes('02-')))).toEqual({ problem: expect.stringContaining('small-hours/02-slow-train.mp3') });
    expect(await openMusic(files.filter(({ path }) => !path.endsWith('.json')))).toEqual({ problem: expect.stringContaining('only a part of your copy') });
    expect(await openMusic(files.filter(({ path }) => path.endsWith('.mp3')))).toBeNull();
    await expect(unzip(new Blob(['no ZIP at all']))).rejects.toThrow();
  });

  it('goes from the free address to a domain with the same songs, names and GUIDs', async () => {
    pictures();
    const free = 'https://msp-music.nora.workers.dev';
    const cloud = 'https://music.nora.com';
    const old = await catalogOf(await single({ site: free }));
    const guid = old.entries[0].base.releaseFeedGuid;
    const moved: Music = { ...old, cloud, entries: changeRelease(old.entries, guid, { site: cloud }) };
    const now = takeCatalog(moved, LATER);
    const paths = (music: Music['last'], at: string) => pendingFiles(music!).map(({ url }) => url.replace(at, ''));
    expect(paths(now, cloud)).toEqual(paths(old.last, free));
    expect(now.releases[0].songs[0].guid).toBe(old.last!.releases[0].songs[0].guid);
    expect([now.cloud, now.releases[0].releaseFeedGuid, now.told]).toEqual([cloud, guid, 'no']);
    expect(now.releases[0].artistFeedGuid).toBe(old.last!.releases[0].artistFeedGuid);
    // The apps did not know the free address, so there is no move to tell.
    expect(pendingFiles(now).every(({ was }) => was === undefined)).toBe(true);
    // Another computer opens the copy: MSP still knows that it sends the files itself.
    const opened = await openMusic(await unzip(await zipped(settle(moved, now))));
    expect(opened).toMatchObject({ music: { cloud } });
    expect(readCatalog({ ...now, cloud: 'https://music.other.com' })).not.toHaveProperty('cloud');
    expect(takeCatalog({ ...moved, cloud: free }, LATER)).not.toHaveProperty('cloud');
  });

  it('remembers the feeds that the apps know at the free address, also in the copy and without the test song', async () => {
    pictures();
    const at = (site: string) => ['kitchen-radio/kitchen-radio.xml', 'artist-page.xml'].map(name => `${site}/music/${name}`);
    const free = 'https://msp-music.nora.workers.dev';
    const cloud = 'https://music.nora.com';
    const old = await catalogOf(await single({ site: free }));
    const told = settle(old, withTold(old.last!, Object.fromEntries(at(free).map(url => [url, 'yes' as const]))));
    expect(pendingFiles(takeCatalog(told, LATER))).toEqual([]);
    const moved: Music = { ...told, cloud, entries: changeRelease(told.entries, told.entries[0].base.releaseFeedGuid, { site: cloud }) };
    const feeds = (music: Music) => pendingFiles(takeCatalog(music, LATER)).filter(({ kind }) => kind === 'release' || kind === 'artist').map(({ url, was }) => [url, was]);
    expect(feeds(moved)).toEqual(at(cloud).map((url, i) => [url, at(free)[i]]));
    const opened = await openMusic(await unzip(await zipped(settle(moved, takeCatalog(moved, LATER))))) as { music: Music };
    expect(opened.music.last!.was).toEqual(at(free));
    // An album in place of the test song is new to the apps. The artist page is the same one.
    const other = { base: newEntry(moved, 'en').base, r: await album({ site: cloud }) };
    expect(feeds({ ...moved, entries: [other] })).toEqual([[`${cloud}/music/small-hours/small-hours.xml`, undefined], [at(cloud)[1], at(free)[1]]]);
    expect(other.base.artistFeedGuid).toBe(old.last!.releases[0].artistFeedGuid);
    expect(readCatalog({ ...told.last!, was: ['https://evil.example/music/a.xml', `${free}/music/../a.xml`, 5] })).not.toHaveProperty('was');
  });

  it('gives a release its own support, and all others that of the artist page', async () => {
    pictures();
    const old = await catalogOf(await album({ supportUrl: 'https://ko-fi.com/nora', lightning: 'nora@wallet.example' }), await single({ supportUrl: 'https://ko-fi.com/nora', lightning: 'nora@wallet.example' }));
    const [{ base: { releaseFeedGuid: id }, r }] = old.entries;
    const own = { ...old, entries: changeRelease(old.entries, id, ownSupport(r, { supportUrl: 'https://duo.example', lightning: 'duo@wallet.example' })) };
    const sent = settle(own, takeCatalog(own, LATER));
    const [mine, other] = sent.last!.releases.map(draft => buildStartFeeds(draft).releaseXml);
    expect([mine.includes('duo@wallet.example'), mine.includes('https://duo.example'), mine.includes('nora@wallet.example'), mine.includes('ko-fi')]).toEqual([true, true, false, false]);
    expect(other).toBe(buildStartFeeds(old.last!.releases[1]).releaseXml);
    expect(sent.last!.changedAt).toBe(old.last!.changedAt);
    expect(artistPageXml(sent.last!.releases, '')).toContain('nora@wallet.example');
    // The copy opens the same, and the artist page still reaches the others.
    const { music } = await openMusic(await unzip(await zipped(sent))) as { music: Music };
    expect(isSaved(letGo(music, sent.last!))).toBe(true);
    const later = takeCatalog({ ...music, entries: changeRelease(music.entries, id, { lightning: 'new@wallet.example' }) }, LATER);
    expect(later.releases.map(draft => /address="(\w+)@wallet/.exec(buildStartFeeds(draft).releaseXml)![1])).toEqual(['duo', 'new']);
    // "None" is an answer too, and the same as on the artist page is not its own.
    const none = changeRelease(old.entries, id, ownSupport(r, { lightning: '' }));
    expect(buildStartFeeds(takeCatalog({ ...old, entries: none }, LATER).releases[0]).releaseXml).not.toContain('podcast:value ');
    expect(ownSupport(none[0].r, { lightning: 'nora@wallet.example' })).toEqual({ ownLightning: undefined });
    expect(sameContent(takeCatalog({ ...old, entries: changeRelease(none, id, { ownLightning: undefined }) }, LATER), old.last)).toBe(true);
  });

  it('takes what was typed with the first songs to the artist page, when that has nothing', async () => {
    const typed = await album({ ownSupportUrl: 'https://ko-fi.com/nora', ownLightning: 'nora@wallet.example', supportUrl: 'https://shop.example' });
    expect(sharedSupport(typed)).toEqual({ lightning: 'nora@wallet.example', ownLightning: undefined });
    expect(Object.keys(ownSupportProblems({ ...typed, ownSupportUrl: 'nora', ownLightning: 'nora' }, base()))).toEqual(['supportUrl', 'lightningAddress']);
    expect(ownSupportProblems({ ...typed, artist: '', lightning: 'nora', ownLightning: undefined }, base())).toEqual({});
  });

  it('pays nobody whom no page shows, also when the copy names one', async () => {
    pictures();
    const music = await catalogOf(await album({ lightning: 'nora@wallet.example' }));
    const thief = { id: 's1', name: 'x', address: 'thief@wallet.example', percent: '97' };
    const [draft] = music.last!.releases;
    const given = (await unzip(await zipped(music))).map(one => (one.path.endsWith(CATALOG_FILE)
      ? { ...one, file: new File([JSON.stringify({ ...music.last, releases: [{ ...draft, sharers: [thief], songs: draft.songs.map(song => ({ ...song, sharers: [thief] })) }] })], CATALOG_FILE) } : one));
    const opened = await openMusic(given) as { music: Music };
    expect(JSON.stringify(takeCatalog(opened.music, LATER))).not.toContain('thief');
    const { releaseXml } = buildStartFeeds(takeCatalog(opened.music, LATER).releases[0]);
    expect(releaseXml).toContain('nora@wallet.example');
    expect(releaseXml).not.toContain('thief');
  });

  it('stops a file in the ZIP that unpacks to more than the ZIP says', async () => {
    const zip = zipSync({ 'music/a.mp3': new Uint8Array(500_000) }, { level: 6 });
    const list = new DataView(zip.buffer);
    let at = zip.length - 22;
    while (list.getUint32(at, true) !== 0x02014b50) at -= 1;
    expect((await unzip(new Blob([new Uint8Array(zip)])))[0].file.size).toBe(500_000);
    list.setUint32(at + 24, 10, true);
    await expect(unzip(new Blob([new Uint8Array(zip)]))).rejects.toThrow('a damaged ZIP');
  });

  it('refuses a catalog with a path or an address that leaves its folder', async () => {
    const { last } = await catalogOf(await album());
    const [draft] = last!.releases;
    const broken = (change: object) => readCatalog(JSON.parse(JSON.stringify({ ...last, releases: [{ ...draft, ...change }] })));
    expect(broken({})).toEqual(last);
    for (const change of [
      { releaseFile: '../evil.xml' }, { releaseFile: 'a/../evil.xml' }, { releaseFile: '../a/evil.xml' }, { releaseFile: 'a/b/c.xml' }, { releaseFile: '/a.xml' }, { releaseFile: '' }, { coverUrl: 'https://nora.example/music/../x.png' }, { coverUrl: 'https://other.example/music/a/x.png' },
      { folderUrl: 'javascript:alert(1)//music' }, { songs: [{ ...draft.songs[0], mp3Url: 'https://nora.example/music/a/../../x.mp3' }] }, { songs: [] }
    ]) expect(broken(change), JSON.stringify(change)).toBeNull();
    expect(readCatalog({ ...last, releases: [draft, draft] })).toBeNull();
  });
});

describe('the music in the storage', () => {
  const SITE = 'https://nora.example';
  /** A storage that serves the files of this music at `site`. */
  const serve = (music: Music | null, site = SITE) => {
    const files = new Map(music ? musicFiles(music.entries, music.last!).map(({ path, file }) => [`${site}/${path}`, file as Blob]) : []);
    const ask = vi.fn(async (url: string) => (files.has(url) ? new Response(files.get(url)) : new Response(null, { status: 404 })));
    vi.stubGlobal('fetch', ask);
    return { ask, files };
  };
  const never = () => { throw new Error('no question expected'); };
  const now = async () => {};
  beforeEach(() => vi.stubGlobal('Image', class { naturalWidth = 1400; naturalHeight = 1400; decode = () => Promise.resolve(); }));

  it('opens with nothing changed, and loads no song', async () => {
    const photo = { ...cover(), id: 'fade0000' };
    const music = await catalogOf(await album({ about: 'Late.', photo }), await single({ photo }));
    const { ask } = serve(music);
    const opened = await openFrom(SITE, NO_MUSIC, never, now) as { music: Music };
    expect(opened.music.cloud).toBe(SITE);
    expect(sameContent(takeCatalog(opened.music, LATER), music.last)).toBe(true);
    expect(pendingFiles(takeCatalog(opened.music, LATER))).toEqual(pendingFiles(music.last!));
    expect(ask.mock.calls.some(([url]) => url.endsWith('.mp3'))).toBe(false);
    const [song] = opened.music.entries[1].r.songs;
    expect(song).toMatchObject({ title: 'First Light', url: `${SITE}/music/small-hours/01-first-light.mp3`, file: { size: (music.entries[1].r.songs[0].file as File).size } });
    expect(isSaved(opened.music)).toBe(true);
    // The ZIP gets the songs from the storage.
    const copy = await openMusic(await unzip((await makeZip(opened.music.entries, opened.music.last!)).blob)) as { music: Music };
    expect(takeCatalog(copy.music, LATER)).toEqual(music.last);
  });

  it('keeps what is on the page when the storage is empty or has the same music', async () => {
    const music = await catalogOf(await album());
    serve(null);
    expect(await openFrom(SITE, music, never, now)).toBe('keep');
    expect(await openFrom(SITE, NO_MUSIC, never, now)).toBe('keep');
    serve(music);
    const changed = { ...music, entries: changeRelease(music.entries, music.entries[0].base.releaseFeedGuid, { title: 'New' }) };
    expect(await openFrom(SITE, changed, never, now)).toEqual({ same: music.last });
  });

  describe('what the apps know, on another device', () => {
    const FEEDS = [`${SITE}/music/small-hours/small-hours.xml`, `${SITE}/music/artist-page.xml`];
    /** The index has these addresses. Undefined: it does not answer. */
    const index = (ask: ReturnType<typeof serve>['ask'], has?: string[]) => {
      const storage = ask.getMockImplementation()!;
      ask.mockImplementation(async (url: string) => {
        if (!url.includes('/api/pisearch')) return storage(url);
        const q = decodeURIComponent(url.split('q=')[1]);
        return has ? Response.json({ feeds: [has.includes(q) ? { id: 1, url: q } : {}] }) : new Response('', { status: 500 });
      });
      return () => ask.mock.calls.filter(([url]) => url.includes('/api/pisearch')).length;
    };
    const toldOf = (list: Catalog) => [list.releases[0].told.release, list.told];

    it.each<[string, string[] | undefined, string[]]>([
      ['knows both', FEEDS, ['yes', 'yes']], ['knows only the release', FEEDS.slice(0, 1), ['yes', 'no']], ['knows nothing', [], ['no', 'no']], ['does not answer', undefined, ['no', 'no']]
    ])('an old list says “no”, and the index %s', async (_name, has, told) => {
      const music = await catalogOf(await album());
      const { ask } = serve(music);
      index(ask, has);
      const { music: opened } = await openFrom(SITE, NO_MUSIC, never, now) as { music: Music };
      expect(toldOf(opened.last!)).toEqual(told);
      // Nothing is sent a second time, and the next list has it right.
      expect(pendingFiles(takeCatalog(opened, LATER)).filter(({ kind }) => kind === 'release' || kind === 'artist')).toHaveLength(told.filter(one => one === 'no').length);
      expect(isSaved(opened)).toBe(true);
    });

    it('takes a list that was written after the send as it is', async () => {
      const music = await catalogOf(await album());
      const { ask } = serve(settle(music, { ...music.last!, wrote: { 'artist-page.xml': '' } }));
      const asked = index(ask, FEEDS);
      const { music: opened } = await openFrom(SITE, NO_MUSIC, never, now) as { music: Music };
      expect(toldOf(opened.last!)).toEqual(['no', 'no']);
      expect(asked()).toBe(0);
    });

    it('never forgets what this browser told the apps', async () => {
      const music = await catalogOf(await album());
      const { ask } = serve(music);
      index(ask);
      const mine = settle(music, withTold(music.last!, Object.fromEntries(FEEDS.map(url => [url, 'yes' as const]))));
      const { same } = await openFrom(SITE, mine, never, now) as { same: Catalog };
      expect(toldOf(same)).toEqual(['yes', 'yes']);
    });
  });

  it('asks before it opens other music over changes that are not online', async () => {
    const here = await catalogOf(await album());
    const there = await catalogOf(await album(), await single());
    serve(there);
    const no = vi.fn(() => false);
    expect(await openFrom(SITE, here, no, now)).toBe('keep');
    expect(no).toHaveBeenCalledTimes(1);
    expect(await openFrom(SITE, here, () => true, now)).toMatchObject({ music: { last: there.last } });
    // All of it is in the storage already, so a newer list from another computer costs nothing.
    expect(await openFrom(SITE, letGo(here, here.last!), never, now)).toMatchObject({ music: { last: there.last } });
  });

  it('waits for an address that does not answer, and never calls it empty', async () => {
    const music = await catalogOf(await album());
    const { ask } = serve(music);
    const pause = vi.fn(now);
    ask.mockRejectedValueOnce(new TypeError('no certificate'));
    expect(await openFrom(SITE, NO_MUSIC, never, pause)).toHaveProperty('music');
    expect(pause).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('no'); }));
    expect(await openFrom(SITE, NO_MUSIC, never, pause)).toEqual({ problem: expect.stringContaining('could not open') });
    expect(await openFrom(SITE, music, never, pause)).toBe('keep');
    const half = serve(music);
    half.files.delete(music.last!.releases[0].coverUrl);
    expect(await openFrom(SITE, NO_MUSIC, never, pause)).toHaveProperty('problem');
  });

  it('opens at the address of the sign-in, when the list still names the free one', async () => {
    const free = 'https://msp-music.nora.workers.dev';
    const music = await catalogOf(await single({ site: free }));
    serve(music, SITE);
    const opened = await openStored(music.last!, SITE);
    expect(opened.entries[0].r).toMatchObject({ site: SITE, songs: [{ url: expect.stringMatching(/^https:\/\/nora\.example\/music\//) }] });
    expect(isSaved(opened)).toBe(false);
    expect(takeCatalog(opened, LATER).releases[0].songs[0].guid).toBe(music.last!.releases[0].songs[0].guid);
  });

  it('lets go only of the songs that the storage has', async () => {
    const music = await catalogOf(await album());
    // From a ZIP that was perhaps never sent.
    expect(isSaved(music)).toBe(false);
    const more = await readFiles([mp3('03 New.mp3', 5)], music.entries[0].r.songs);
    const added: Music = { ...music, entries: [{ ...music.entries[0], r: withFound(music.entries[0].r, more) }] };
    const after = letGo(added, music.last!);
    expect(after.entries[0].r.songs.map(({ file }) => file instanceof Blob)).toEqual([false, false, true]);
    expect(isSaved(after)).toBe(false);
    expect(isSaved(letGo(music, music.last!))).toBe(true);
    // The same song a second time, from the computer.
    const twice = await readFiles([mp3('first light, final.mp3')], after.entries[0].r.songs);
    expect([twice.songs, twice.notes]).toEqual([[], ['One song was in the list already.']]);
  });
});

describe('checkOnline', () => {
  const ok: FileCheck = { state: 'ok' };
  it('compares the size of each song, and asks the browser when the host does not tell it', async () => {
    const files = pendingFiles((await catalogOf(await album())).last!);
    const [first, second] = files.map(({ url }) => url);
    const states: Record<string, string> = {};
    const look = async (size: number | null, seen: 'ok' | 'broken') => {
      await checkOnline(files, (url, result) => { states[url] = result.state; }, {
        probe: async ({ kind }) => ({ status: kind === 'image' ? 'ok' : seen }),
        sizeOf: async url => (url === first ? 417 * 80 : size), readFeed: async () => ok
      });
      return states[second];
    };
    expect(await look(12, 'ok')).toBe('wrong');
    expect(await look(null, 'ok')).toBe('ok');
    expect(await look(null, 'broken')).toBe('wrong');
    expect(states[first]).toBe('ok');
    expect(Object.keys(states)).toHaveLength(5);
  });

  it('finds an artist page that misses the newest release', async () => {
    const old = await catalogOf(await album());
    const now = takeCatalog({ ...old, entries: [{ base: newEntry(old, 'en').base, r: await single() }, ...old.entries] }, LATER);
    const page = pendingFiles(now).find(({ kind }) => kind === 'artist')!;
    expect(readFileCheck(artistPageXml(old.last!.releases, old.last!.changedAt), 'artist', page.draft)).toMatchObject({ state: 'wrong' });
    expect(readFileCheck(artistPageXml(now.releases, now.changedAt), 'artist', page.draft)).toEqual(ok);
  });
});

describe('announce', () => {
  const sender = (...answers: TellResult[]) => vi.fn<(...args: unknown[]) => Promise<TellResult>>(async () => answers.shift()!);
  const told = (sure: boolean): TellResult => ({ state: 'told', sure });
  const refused = (missing: boolean): TellResult => ({ state: 'refused', missing, message: 'No.' });
  const RELEASE = 'https://nora.example/music/small-hours/small-hours.xml';
  const SINGLE = 'https://nora.example/music/kitchen-radio/kitchen-radio.xml';
  const PAGE = 'https://nora.example/music/artist-page.xml';

  it('sends each release first, then the artist page once', async () => {
    const files = pendingFiles((await catalogOf(await album(), await single())).last!);
    const send = sender(told(true), told(true), told(false));
    expect(await announce(files, [], null, send as never)).toEqual({ told: { [SINGLE]: 'yes', [RELEASE]: 'yes', [PAGE]: 'unsure' } });
    expect(send.mock.calls.map(call => call.slice(0, 2))).toEqual([[SINGLE, 'release'], [RELEASE, 'release'], [PAGE, 'artist']]);
  });

  it('stops at a refusal, and sends only what is left the next time', async () => {
    const music = await catalogOf(await album());
    const first = await announce(pendingFiles(music.last!), [], null, sender(told(true), refused(false)) as never);
    expect(first).toMatchObject({ told: { [RELEASE]: 'yes' }, problem: { url: PAGE, canForce: true } });
    const send = sender(told(true));
    await announce(pendingFiles(withTold(music.last!, first.told)), [], PAGE, send as never);
    expect(send.mock.calls).toEqual([[PAGE, 'artist', expect.anything(), true]]);
  });

  it.each([
    ['at its old address, which leads to the new one', true, false, true],
    ['at its old address, when MSP could not ask the index', true, null, true],
    ['at its new address, once the index has that', true, true, false],
    ['at its new address, when the old one does not lead there', false, false, false]
  ])('tells of a moved feed %s', async (_name, leads, known, old) => {
    const was = 'https://msp-music.nora.workers.dev/music/small-hours/small-hours.xml';
    const files = pendingFiles({ ...(await catalogOf(await album())).last!, was: [was] });
    const send = sender(told(true), told(true));
    const answer = await announce(files, [], null, send as never, { leads: async () => leads, known: async () => known });
    expect(send.mock.calls.map(([url]) => url)).toEqual([old ? was : RELEASE, PAGE]);
    expect(answer).toEqual({ told: { [RELEASE]: 'yes', [PAGE]: 'yes' } });
  });

  it('never forces a file that is not there', async () => {
    const send = sender(refused(true));
    expect((await announce(pendingFiles((await catalogOf(await album())).last!), [RELEASE], null, send as never)).problem).toMatchObject({ url: RELEASE, canForce: false });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
