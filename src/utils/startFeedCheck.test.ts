import { describe, expect, it, vi } from 'vitest';
import { checkFile, readFileCheck, tellApps } from './startFeedCheck';
import type { apiFetch } from './api';
import { buildStartFeeds, createStartDraft, createStartSong, editDraft, withSong } from './startFeeds';

const URLS = { release: 'https://band.example/music/low_tide.xml', artist: 'https://band.example/music/artist-page.xml' };

const draft = {
  ...createStartDraft('en', new Date('2026-12-21T10:00:00Z')),
  kind: 'song' as const, artistName: 'The Paper Lanterns',
  songs: [{ ...createStartSong(), title: 'Low Tide', mp3Url: 'https://band.example/music/low-tide.mp3', duration: '00:03:25', fileSize: '3280000' }],
  coverUrl: 'https://band.example/music/low-tide.jpg', releaseText: 'A song about the sea.',
  place: 'folder' as const, folderUrl: 'https://band.example/music'
};
const { releaseXml, artistXml } = buildStartFeeds(draft);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('readFileCheck', () => {
  it('takes the two files that the artist downloaded', () => {
    expect(readFileCheck(releaseXml, 'release', draft)).toEqual({ state: 'ok' });
    expect(readFileCheck(artistXml, 'artist', draft)).toEqual({ state: 'ok' });
  });
  it('names two files that changed places', () => {
    expect(readFileCheck(artistXml, 'release', draft)).toMatchObject({ state: 'wrong', message: expect.stringContaining('This is your artist page') });
    expect(readFileCheck(releaseXml, 'artist', draft)).toMatchObject({ state: 'wrong', message: expect.stringContaining('This is your song file') });
  });
  it('calls an album an album', () => {
    const album = { ...draft, kind: 'album' as const, albumTitle: 'Harbor Songs' };
    expect(readFileCheck(buildStartFeeds(album).releaseXml, 'artist', album)).toMatchObject({ message: expect.stringContaining('This is your album file') });
  });
  it('refuses the feed of something else', () => {
    const other = buildStartFeeds({ ...draft, releaseFeedGuid: crypto.randomUUID() }).releaseXml;
    expect(readFileCheck(other, 'release', draft)).toMatchObject({ state: 'wrong', message: expect.stringContaining('another feed') });
  });
  it('refuses a copy from before the last change', () => {
    const edited = editDraft(draft, withSong(draft, draft.songs[0].guid, { title: 'High Tide' }), new Date('2026-12-21T11:00:00Z'));
    expect(readFileCheck(releaseXml, 'release', edited)).toMatchObject({ state: 'wrong', message: expect.stringContaining('older copy') });
    expect(readFileCheck(buildStartFeeds(edited).releaseXml, 'release', edited)).toEqual({ state: 'ok' });
  });
  it('takes a newer copy: the artist changed the feed in the editor and uploaded it', () => {
    const newer = editDraft(draft, withSong(draft, draft.songs[0].guid, { title: 'High Tide' }), new Date('2027-01-01T11:00:00Z'));
    expect(readFileCheck(buildStartFeeds(newer).releaseXml, 'release', draft)).toEqual({ state: 'ok' });
  });
  it.each(['<html><body>Not here</body></html>', '', '<rss', '<rss version="2.0"></rss>'])('refuses %j, which is no feed', xml => {
    expect(readFileCheck(xml, 'release', draft)).toMatchObject({ state: 'wrong' });
  });
});

describe('checkFile', () => {
  it('reads the file through the proxy, never from a cache: the artist may have uploaded it again', async () => {
    const send = vi.fn<typeof apiFetch>(async () => new Response(releaseXml));
    expect(await checkFile(` ${URLS.release} `, 'release', draft, send)).toEqual({ state: 'ok' });
    expect(send.mock.calls).toEqual([[`/api/proxy-feed?url=${encodeURIComponent(URLS.release)}`, { cache: 'no-store' }]]);
  });
  it.each(['not-found', 'not-a-feed', 'unsafe-address', 'invalid-url'])('is sure that %s is wrong', async code => {
    const result = await checkFile(URLS.release, 'release', draft, async () => json(502, { error: 'x', code }));
    expect(result.state).toBe('wrong');
  });
  it.each(['blocked', 'timeout', 'rate-limited', 'upstream-error', 'something new'])('is not sure after %s', async code => {
    const result = await checkFile(URLS.release, 'release', draft, async () => json(502, { error: 'x', code }));
    expect(result).toMatchObject({ state: 'unread', message: expect.stringMatching(/\.$/) });
  });
  it('is not sure when MSP itself does not answer', async () => {
    expect((await checkFile(URLS.release, 'release', draft, async () => { throw new TypeError('offline'); })).state).toBe('unread');
    expect((await checkFile(URLS.release, 'release', draft, async () => new Response('<h1>500</h1>', { status: 500 }))).state).toBe('unread');
  });
});

describe('tellApps', () => {
  const paramsOf = (path: string) => Object.fromEntries(new URL(path, 'https://msp.example').searchParams);

  it('names each feed with its GUID and its medium', async () => {
    const send = vi.fn<typeof apiFetch>(async () => json(200, { success: true }));
    expect(await tellApps(URLS.release, 'release', draft, false, send)).toEqual({ state: 'told', sure: true });
    expect(await tellApps(URLS.artist, 'artist', draft, true, send)).toEqual({ state: 'told', sure: false });
    expect(send.mock.calls.map(([path]) => path.split('?')[0])).toEqual(['/api/pubnotify', '/api/pubnotify']);
    expect(paramsOf(send.mock.calls[0][0])).toEqual({ url: URLS.release, guid: draft.releaseFeedGuid, medium: 'music' });
    expect(paramsOf(send.mock.calls[1][0])).toEqual({ url: URLS.artist, guid: draft.artistFeedGuid, medium: 'publisher', force: '1' });
  });
  it.each([true, 'true'])('is sure when Podcast Index queued a new feed (status %o): it has no id yet', async status => {
    const send = async () => json(200, { success: true, podcastIndexId: null, addResult: { httpStatus: 200, status, description: 'Feed added' } });
    expect(await tellApps(URLS.release, 'release', draft, false, send)).toEqual({ state: 'told', sure: true });
  });
  it('does not doubt the files when Podcast Index refused the key of MSP', async () => {
    const send = async () => json(200, { success: true, podcastIndexId: null, addResult: { httpStatus: 401, description: 'empty response body' } });
    expect(await tellApps(URLS.release, 'release', draft, false, send)).toEqual({ state: 'told', sure: true });
    expect(await tellApps(URLS.release, 'release', draft, true, send)).toEqual({ state: 'told', sure: false });
  });
  it('is not sure when Podcast Index gave no clear answer', async () => {
    for (const addResult of [{ httpStatus: 200, description: 'empty response body' }, { error: 'fetch failed' }]) {
      const send = async () => json(200, { success: true, podcastIndexId: null, addResult });
      expect(await tellApps(URLS.release, 'release', draft, false, send)).toEqual({ state: 'told', sure: false });
    }
  });
  it('is not sure when Podcast Index did not take the feed', async () => {
    const send = async () => json(200, { success: true, podcastIndexId: null, addResult: { httpStatus: 400, description: 'Bad feed' } });
    expect(await tellApps(URLS.release, 'release', draft, false, send)).toEqual({ state: 'told', sure: false });
    const silent = async () => json(200, { success: true, podcastIndexId: null, addResult: { httpStatus: 200, status: 'false', description: null } });
    expect(await tellApps(URLS.release, 'release', draft, false, silent)).toEqual({ state: 'told', sure: false });
  });
  it('tells a refusal of the address from a failure', async () => {
    const refusal = { error: 'The feed host refused our crawler.', reachability: { ok: false, status: 403, looksLikeFeed: false, reason: 'blocked' } };
    expect(await tellApps(URLS.release, 'release', draft, false, async () => json(400, refusal))).toMatchObject({ state: 'refused', missing: false, message: expect.stringContaining('did not let MSP read') });
    const gone = { ...refusal, reachability: { ...refusal.reachability, status: 404, reason: 'not-found' } };
    expect(await tellApps(URLS.release, 'release', draft, false, async () => json(400, gone))).toMatchObject({ state: 'refused', missing: true, message: expect.stringContaining('no file at this address') });
    expect(await tellApps(URLS.release, 'release', draft, false, async () => json(429, { error: 'Too many. Try again later.' })))
      .toMatchObject({ state: 'failed', message: expect.stringContaining('many times') });
    expect((await tellApps(URLS.release, 'release', draft, false, async () => { throw new TypeError('offline'); })).state).toBe('failed');
    expect((await tellApps(URLS.release, 'release', draft, false, async () => new Response('<h1>', { status: 500 }))).state).toBe('failed');
  });
});
