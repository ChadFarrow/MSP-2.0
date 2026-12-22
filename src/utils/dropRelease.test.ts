import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromFileName, MAX_FILE_BYTES, readFiles, withFound } from './dropFiles';
import { emptyRelease, fromDraft, isTaken, missingFields, musicFolderUrl, siteProblem, takeDraft, type DropRelease } from './dropRelease';
import { announce, checkOnline, onlineFiles } from './dropOnline';
import { makeZip } from './dropZip';
import { getSaveBlockers, getShouldFixIssues } from './feedChecks';
import { buildStartFeeds, createStartDraft, START_STEPS, stepProblems } from './startFeeds';
import type { FileCheck, TellResult } from './startFeedCheck';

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
const cover = () => ({ file: new Blob(['picture'], { type: 'image/png' }), url: 'blob:cover', width: 1400, height: 1400, fromSong: false });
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
  it('takes no WAV, also when it has the name of an MP3', async () => {
    const found = await readFiles([wav('a.wav'), wav('b.mp3'), new File(['x'], 'c.AIFF'), mp3('d.mp3')], []);
    expect(found.songs.map(song => song.file.name)).toEqual(['d.mp3']);
    expect(found.notes).toEqual([expect.stringMatching(/^Left out: a\.wav, c\.AIFF, b\.mp3\. MSP takes no WAV/)]);
  });

  it('takes a file of 100 MB and none above it', async () => {
    const sized = (name: string, size: number) => Object.defineProperty(mp3(name), 'size', { value: size });
    const over = await readFiles([sized('over.flac', MAX_FILE_BYTES + 1), sized('huge.png', MAX_FILE_BYTES + 1)], []);
    expect(over.songs).toEqual([]);
    expect(over.cover).toBeNull();
    expect(over.notes).toEqual(['Left out: over.flac, huge.png. A file can be 100 MB at most. An MP3 is much smaller.']);
    expect((await readFiles([sized('edge.mp3', MAX_FILE_BYTES)], [])).notes.join()).not.toMatch(/100 MB/);
  });

  it('puts the songs in the order of their numbers, and says what it left out', async () => {
    const files = [mp3('10 Ten.mp3', 2), mp3('2 Two.mp3', 3), mp3('01_first_light.mp3'), new File(['x'], 'notes.txt'), new File(['x'], '.DS_Store'), new File(['x'], '._01.mp3')];
    const { songs, notes } = await readFiles(files, []);
    expect(songs.map(song => song.title)).toEqual(['First light', 'Two', 'Ten']);
    expect(songs.every(song => song.guessed && song.seconds > 1)).toBe(true);
    expect(notes).toEqual([expect.stringMatching(/^Left out: notes\.txt\./)]);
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

describe('the address of the website', () => {
  it.each([
    ['nora.example', 'https://nora.example/music'],
    ['https://nora.example/', 'https://nora.example/music'],
    ['https://nora.example/files/music/', 'https://nora.example/files/music'],
    ['', '']
  ])('%s', (typed, url) => expect(musicFolderUrl(typed)).toBe(url));

  it.each(['', 'nora', 'ftp://nora.example', 'https://nora.example/?page=2', 'https://nora.example/index.html', 'https://me:pw@nora.example', 'my site.example', 'javascript:alert(1)'])(
    'refuses "%s"', typed => expect(siteProblem(typed, base())).toBeTruthy());
  it.each(['nora.example', 'https://nora.example/files', 'https://nora.example/music'])('takes "%s"', typed => expect(siteProblem(typed, base())).toBeNull());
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
    expect(releaseXml).toContain('url="https://nora.example/music/small_hours/01-first-light.mp3"');
    expect(artistXml).toContain('feedUrl="https://nora.example/music/small_hours.xml"');
    expect(draft.songs[0].fileSize).toBe(String(417 * 80));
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
    expect(second.releaseFile).toBe('small_hours.xml');
    expect(second.coverUrl).toBe(first.coverUrl);
    expect(second.changedAt).not.toBe(first.changedAt);
    expect(second.told).toEqual({ release: 'no', artist: 'no' });
  });

  it('says what is missing', async () => {
    const r = await album({ artist: ' ', title: '', cover: null });
    expect(missingFields(r)).toEqual(['artist', 'title', 'cover']);
    expect(missingFields({ ...r, artist: 'Nora', cover: cover(), songs: [{ ...r.songs[0], title: '' }] })).toEqual([`song-${r.songs[0].id}`]);
  });
});

describe('the same songs, dropped again later', () => {
  it('gives the same release: GUIDs, order and answers', async () => {
    const r = await album({ about: 'Late songs.', supportUrl: 'https://ko-fi.com/nora' });
    const draft = takeDraft({ ...r, songs: [r.songs[1], { ...r.songs[0], title: 'First Light (live)', explicit: true }] }, base());
    const again = await readFiles([mp3('new.mp3', 9), mp3('01 First Light.mp3'), mp3('02 Slow Train.mp3', 1)], []);
    const back = fromDraft(again.songs, cover(), draft)!;
    expect(back.songs.map(song => song.title)).toEqual(['Slow Train', 'First Light (live)', 'New']);
    expect(takeDraft({ ...back, songs: back.songs.slice(0, 2) }, draft, LATER)).toEqual(draft);
  });

  it('is not the same release when no song fits', async () => {
    const draft = takeDraft(await album(), base());
    expect(fromDraft((await readFiles([mp3('other.mp3', 30)], [])).songs, null, draft)).toBeNull();
  });
});

describe('makeZip', () => {
  it('holds one folder, with every file at its address', async () => {
    const r = await album();
    const draft = takeDraft(r, base());
    const { blob, name } = await makeZip(r, draft);
    expect(name).toBe('small_hours.zip');
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const site = musicFolderUrl(r.site).replace(/music$/, '');
    expect(Object.keys(files).map(path => site + path)).toEqual(onlineFiles(draft).map(({ url }) => url));
    expect(files['music/small_hours/02-slow-train.mp3']).toEqual(new Uint8Array(await r.songs[1].file.arrayBuffer()));
    expect(strFromU8(files['music/artist-page.xml'])).toBe(buildStartFeeds(draft).artistXml);
  });
});

describe('checkOnline', () => {
  const ok: FileCheck = { state: 'ok' };
  it('compares the size of each song, and asks the browser when the host does not tell it', async () => {
    const draft = takeDraft(await album(), base());
    const [first, second] = draft.songs.map(song => song.mp3Url);
    const states: Record<string, string> = {};
    const look = async (size: number | null, seen: 'ok' | 'broken') => {
      await checkOnline(draft, (url, result) => { states[url] = result.state; }, {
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
});

describe('announce', () => {
  const sender = (...answers: TellResult[]) => vi.fn<(...args: unknown[]) => Promise<TellResult>>(async () => answers.shift()!);
  const told = (sure: boolean): TellResult => ({ state: 'told', sure });
  const refused = (missing: boolean): TellResult => ({ state: 'refused', missing, message: 'No.' });

  it('sends the release first, then the artist page', async () => {
    const draft = takeDraft(await album(), base());
    const send = sender(told(true), told(false));
    expect(await announce(draft, [], null, send as never)).toEqual({ told: { release: 'yes', artist: 'unsure' } });
    expect(send.mock.calls.map(call => call[0])).toEqual(['https://nora.example/music/small_hours.xml', 'https://nora.example/music/artist-page.xml']);
  });

  it('stops at a refusal, and sends only what is left the next time', async () => {
    const draft = takeDraft(await album(), base());
    const first = await announce(draft, [], null, sender(told(true), refused(false)) as never);
    expect(first).toMatchObject({ told: { release: 'yes', artist: 'no' }, problem: { which: 'artist', canForce: true } });
    const send = sender(told(true));
    await announce({ ...draft, told: first.told }, [], 'artist', send as never);
    expect(send.mock.calls).toEqual([[expect.stringContaining('artist-page.xml'), 'artist', expect.anything(), true]]);
  });

  it('never forces a file that is not there', async () => {
    const draft = takeDraft(await album(), base());
    const send = sender(refused(true));
    expect((await announce(draft, ['release'], null, send as never)).problem).toMatchObject({ which: 'release', canForce: false });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
