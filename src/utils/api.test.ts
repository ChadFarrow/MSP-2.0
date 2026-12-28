import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, isRealTest } from './api';
import { announce } from './dropOnline';
import type { OnlineFile } from './dropOnline';

const HOME = 'https://music.hostmyownmusic.com/music';
const FREE = 'https://msp-music.nora.workers.dev/music';
const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));
const files = (folder: string) => [['demos.xml', 'release'], ['artist-page.xml', 'artist']].map(([name, kind]) => ({
  url: `${folder}/${name}`, kind, group: 'Demos', was: `${FREE}/${name}`, draft: { releaseFeedGuid: 'r', artistFeedGuid: 'a' }
}) as unknown as OnlineFile);

afterEach(() => vi.unstubAllGlobals());

describe('the preview tells the apps for the one test address only', () => {
  it('knows the test address', () => {
    expect(isRealTest(`${HOME}/demos.xml`)).toBe(true);
    for (const url of ['https://music.hostmyownmusic.com.example.com/music/a.xml', 'http://music.hostmyownmusic.com/music/a.xml', 'https://hostmyownmusic.com/music/a.xml', `${FREE}/a.xml`, '']) expect(isRealTest(url)).toBe(false);
  });

  it('refuses each other address before a request', async () => {
    vi.stubGlobal('fetch', vi.fn());
    await expect(apiFetch(`/api/pubnotify?url=${encodeURIComponent(`${FREE}/demos.xml`)}`)).rejects.toThrow('tells nobody');
    await expect(apiFetch('/api/pubnotify')).rejects.toThrow('tells nobody');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the release and the artist page of the test address, one time each, at the new address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true }))));
    const { told, problem } = await announce(files(HOME), [], null);
    expect(problem).toBeUndefined();
    expect(told).toEqual({ [`${HOME}/demos.xml`]: 'yes', [`${HOME}/artist-page.xml`]: 'yes' });
    expect(asked()).toEqual([['demos.xml', 'r', 'music'], ['artist-page.xml', 'a', 'publisher']]
      .map(([name, guid, medium]) => `https://musicsideproject.com/api/pubnotify?${new URLSearchParams({ url: `${HOME}/${name}`, guid, medium })}`));
  });

  it('only pretends for other music', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"feeds":[]}')));
    const { told } = await announce(files('https://music.other.example/music'), [], null);
    expect(Object.values(told)).toEqual(['yes', 'yes']);
    expect(asked().filter(url => url.includes('pubnotify'))).toEqual([]);
  });
});
