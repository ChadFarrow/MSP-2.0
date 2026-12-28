import { describe, expect, it, vi } from 'vitest';
import { changeRelease, newEntry, NO_MUSIC, readCatalog, settle, withTold, type Catalog, type Music } from './dropCatalog';
import { KeepError, keepOnline, keptFiles, takeFresh } from './dropMerge';
import { sumOf, type DropRelease } from './dropRelease';
import type { Album, PublisherFeed } from '../types/feed';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';

const SITE = 'https://music.nora.com';
const FREE = 'https://msp-music.nora.workers.dev';
const song = (title: string, words = title) => ({ id: crypto.randomUUID(), title, guessed: false, explicit: false, seconds: 60, file: new File([words], 'x.mp3'), url: '' });
const cover = (id = 'c0ffee00') => ({ id, file: new Blob([id]), url: '', width: 1400, height: 1400, fromSong: false });
const add = (music: Music, change: Partial<DropRelease>): Music => {
  const { base, r } = newEntry(music, 'en');
  return { ...music, entries: [{ base, r: { ...r, artist: 'Nora', site: SITE, cover: cover(), lightning: 'nora@wallet.example', ...change } }, ...music.entries] };
};
const edit = (music: Music, change: Partial<DropRelease>, n = 0): Music => ({ ...music, entries: changeRelease(music.entries, music.entries[n].base.releaseFeedGuid, change) });

/** The artist's storage, with the program of MSP in front of it. */
function storage(site = SITE) {
  const files = new Map<string, { file: Blob; sum?: string }>();
  let asks: string[] = [];
  const ask = vi.fn(async (url: string, init?: RequestInit) => {
    const one = files.get(url);
    return one ? new Response(init?.method === 'HEAD' ? null : one.file, { headers: one.sum ? { 'x-sha256': one.sum } : {} }) : new Response(null, { status: 404 });
  });
  return {
    files, ask,
    asks: () => asks,
    /** As the page does it. */
    async send(music: Music, stopAt = ''): Promise<Music> {
      const list = files.get(`${site}/msp/msp-catalog.json`);
      const there = list ? readCatalog(JSON.parse(await list.file.text())) : null;
      const fresh = await takeFresh(music, ask as never);
      const keep = await keepOnline(fresh, there ?? music.last, ask as never);
      asks = keep.asks;
      const now: Catalog = { ...fresh, wrote: keep.wrote };
      for (const { path, file } of keptFiles(music.entries, now, keep)) {
        files.set(`${site}/${path}`, { file: file as Blob, sum: await sumOf(file as Blob) });
        if (path === stopAt) break;
      }
      return settle(music, now);
    },
    text: (path: string) => files.get(`${site}/music/${path}`)!.file.text(),
    /** The artist takes the feed to the full editor, and puts the new file over the old one on the Cloudflare website. */
    async album(path: string, change: (feed: Album) => Partial<Album>) {
      const feed = parseRssFeed(await this.text(path));
      files.set(`${site}/music/${path}`, { file: new Blob([generateRssFeed({ ...feed, ...change(feed), lastBuildDate: 'Mon, 04 Jan 2027 10:00:00 GMT' })]) });
    },
    async page(change: (feed: PublisherFeed) => Partial<PublisherFeed>) {
      const feed = parsePublisherRssFeed(await this.text('artist-page.xml'));
      files.set(`${site}/music/artist-page.xml`, { file: new Blob([generatePublisherRssFeed({ ...feed, ...change(feed) })]) });
    }
  };
}
const told = (music: Music): Music => settle(music, withTold(music.last!, Object.fromEntries([...music.last!.releases.map(draft => `${draft.folderUrl}/${draft.releaseFile}`), `${SITE}/music/artist-page.xml`].map(url => [url, 'yes' as const]))));

const FRIEND = { name: 'Mia', address: 'mia@wallet.example', split: 20, type: 'lnaddress' as const };
const withFriend = (feed: Album | PublisherFeed) => ({ value: { ...feed.value, recipients: [{ ...feed.value.recipients[0], split: 78 }, FRIEND, ...feed.value.recipients.slice(1)] } });
const person = { id: '1', name: 'Mia Bass', roles: [{ group: 'music' as const, role: 'bassist' as const }] };
const extras = (feed: Album): Partial<Album> => ({
  ...withFriend(feed), persons: [person] as never, categories: ['Music'], description: 'A long text about Hello.',
  tracks: feed.tracks.map(track => ({ ...track, transcriptUrl: `${SITE}/lyrics.srt` }))
});
const PAID = [['nora@wallet.example', 78], ['mia@wallet.example', 20]];
const paid = (feed: Album | PublisherFeed) => feed.value.recipients.slice(0, 2).map(({ address, split }) => [address, split]);

describe('what the artist added in the full editor', () => {
  const start = async () => {
    const store = storage();
    const music = told(await store.send(add(NO_MUSIC, { songs: [song('Hello')] })));
    return { store, music };
  };

  it('stays, a person and a payment split too, when another release goes online', async () => {
    const { store, music } = await start();
    await store.album('hello/hello.xml', extras);
    const before = await store.text('hello/hello.xml');
    const next = await store.send(add(music, { songs: [song('Second')] }));
    // Not one letter: this release did not change here.
    expect(await store.text('hello/hello.xml')).toBe(before);
    expect(store.asks()).toEqual([]);
    expect(next.last!.wrote).toMatchObject({ 'hello/hello.xml': '', 'second/second.xml': expect.stringMatching(/^[0-9a-f]{64}$/) });
    // And the next time, although the file now has the note of MSP's own upload.
    await store.send(add(told(next), { songs: [song('Third')] }));
    expect(await store.text('hello/hello.xml')).toBe(before);
  });

  it('stays when another program put the file there with a checksum', async () => {
    const { store, music } = await start();
    await store.album('hello/hello.xml', extras);
    const one = store.files.get(`${SITE}/music/hello/hello.xml`)!;
    one.sum = await sumOf(one.file);
    await store.send(edit(music, { about: 'New.' }));
    expect(paid(parseRssFeed(await store.text('hello/hello.xml')))).toEqual(PAID);
  });

  it('stays after an upload that stopped', async () => {
    const { store, music } = await start();
    await store.album('hello/hello.xml', extras);
    const before = await store.text('hello/hello.xml');
    const more = add(music, { songs: [song('Second')] });
    await store.send(more, 'music/hello/hello.xml');
    await store.send(more);
    expect(await store.text('hello/hello.xml')).toBe(before);
  });

  it('stays when the same release changes here, and the change arrives', async () => {
    const { store, music } = await start();
    await store.album('hello/hello.xml', extras);
    const [hello] = music.entries[0].r.songs;
    for (const songs of [[{ ...hello, title: 'Hello again' }], [{ ...hello, title: 'Hello again' }, song('Goodbye')]]) {
      await store.send(edit(music, { songs, title: 'Two songs' }));
      const feed = parseRssFeed(await store.text('hello/hello.xml'));
      expect(feed.tracks.map(({ title }) => title)).toEqual(songs.map(({ title }) => title));
      expect(feed.tracks[0].transcriptUrl).toBe(`${SITE}/lyrics.srt`);
      expect(feed.persons).toMatchObject([{ name: 'Mia Bass' }]);
      expect(paid(feed)).toEqual(PAID);
      expect(feed.categories).toEqual(['Music']);
      // The text here is only the automatic one.
      expect(feed.description).toBe('A long text about Hello.');
      expect(store.asks()).toEqual([]);
    }
    expect(Date.parse(parseRssFeed(await store.text('hello/hello.xml')).lastBuildDate)).not.toBeNaN();
  });

  it('keeps the split of the others when the Lightning address changes here', async () => {
    const { store, music } = await start();
    await store.album('hello/hello.xml', feed => ({ ...extras(feed), tracks: feed.tracks.map(track => ({ ...track, overrideValue: true, value: { ...withFriend(feed).value, recipients: [{ ...feed.value.recipients[0], split: 50 }, { ...FRIEND, split: 50 }] } })) }));
    await store.page(withFriend);
    await store.send(edit(music, { lightning: 'new@wallet.example' }));
    const feed = parseRssFeed(await store.text('hello/hello.xml'));
    expect(paid(feed)).toEqual([['new@wallet.example', 78], PAID[1]]);
    expect(feed.tracks[0].value!.recipients.map(({ address, split }) => [address, split])).toEqual([['new@wallet.example', 50], ['mia@wallet.example', 50]]);
    expect(paid(parsePublisherRssFeed(await store.text('artist-page.xml')))).toEqual([['new@wallet.example', 78], PAID[1]]);
    expect(store.asks()).toEqual([]);
  });

  it('keeps an extra album on the artist page, and still takes one out here', async () => {
    const { store, music } = await start();
    const two = told(await store.send(add(music, { songs: [song('Second')] })));
    const extra = { feedGuid: crypto.randomUUID(), feedUrl: 'https://other.example/old.xml', title: 'Old album', medium: 'music' };
    await store.page(feed => ({ ...withFriend(feed), remoteItems: [...feed.remoteItems, extra as never] }));
    const titles = async () => parsePublisherRssFeed(await store.text('artist-page.xml')).remoteItems.map(({ feedUrl }) => feedUrl!.split('/').pop());
    const three = told(await store.send(add(two, { songs: [song('Third')] })));
    expect(await titles()).toEqual(['third.xml', 'second.xml', 'hello.xml', 'old.xml']);
    await store.send({ ...three, entries: three.entries.filter(({ r }) => r.songs[0].title !== 'Second') });
    expect(await titles()).toEqual(['third.xml', 'hello.xml', 'old.xml']);
    expect(paid(parsePublisherRssFeed(await store.text('artist-page.xml')))).toEqual(PAID);
  });

  it('is a question when the same thing changed here too, or a song went out there', async () => {
    const { store, music } = await start();
    await store.album('hello/hello.xml', feed => ({ ...extras(feed), title: 'Hello there', tracks: [] }));
    await store.send(edit(music, { songs: [{ ...music.entries[0].r.songs[0], title: 'Hello here' }], about: 'My own text.' }));
    expect(store.asks()).toHaveLength(1);
    for (const part of ['“Hello here”: ', 'the title', 'the text', '“Hello here”, which you took out there']) expect(store.asks()[0]).toContain(part);
    expect(parseRssFeed(await store.text('hello/hello.xml'))).toMatchObject({ title: 'Hello here', description: 'My own text.', categories: ['Music'], tracks: [{ title: 'Hello here' }] });
  });

  it('goes along to a domain', async () => {
    const free = storage(FREE);
    const music = await free.send(add(NO_MUSIC, { songs: [song('Hello')], site: FREE }));
    await free.album('hello/hello.xml', extras);
    // The same storage has another address now.
    const store = storage();
    for (const [url, one] of free.files) store.files.set(url.replace(FREE, SITE), one);
    await store.send(edit(music, { site: SITE }));
    const feed = parseRssFeed(await store.text('hello/hello.xml'));
    expect(paid(feed)).toEqual(PAID);
    expect(feed.tracks[0]).toMatchObject({ enclosureUrl: `${SITE}/music/hello/01-hello.mp3`, transcriptUrl: `${SITE}/lyrics.srt` });
    expect(store.asks()).toEqual([]);
  });

  it('is never written over when MSP cannot read it', async () => {
    const { store, music } = await start();
    store.files.set(`${SITE}/music/hello/hello.xml`, { file: new Blob(['<rss><channel><podcast:guid>' + music.last!.releases[0].releaseFeedGuid]) });
    const changed = edit(music, { about: 'New.' });
    const before = [...store.files];
    await expect(store.send(changed)).rejects.toMatchObject({ why: 'unread', message: '“Hello”' });
    store.ask.mockResolvedValue(new Response(null, { status: 500 }));
    await expect(store.send(changed)).rejects.toThrow();
    expect([...store.files]).toEqual(before);
  });

  it('a feed that only MSP wrote is written new', async () => {
    const { store, music } = await start();
    const next = await store.send(edit(music, { about: 'New.' }));
    expect(next.last!.wrote!['hello/hello.xml']).toBe(await sumOf(new Blob([await store.text('hello/hello.xml')])));
    expect(parseRssFeed(await store.text('hello/hello.xml')).description).toBe('New.');
  });
});

describe('the address of something new', () => {
  it('is never the one of a release that went out, also much later', async () => {
    const store = storage();
    const two = await store.send(add(add(NO_MUSIC, { songs: [song('Hello')] }), { songs: [song('Other')] }));
    const old = [...store.files].filter(([url]) => url.includes('/hello/'));
    const out: Music = { ...two, entries: two.entries.slice(0, 1) };
    const again = await store.send(add(out, { songs: [song('Hello', 'another recording')] }));
    expect(again.last!.releases[0].releaseFile).toBe('hello-2/hello-2.xml');
    // The list does not know the first two any more, but the storage does.
    const later = await store.send(add(await store.send(out), { songs: [song('Hello', 'a third one')] }));
    expect(later.last!.releases[0].releaseFile).toBe('hello-3/hello-3.xml');
    expect([...store.files].filter(([url]) => url.includes('/hello/'))).toEqual(old);
  });

  it('is never the one of a song that went out, but an upload that stopped goes on', async () => {
    const store = storage();
    const music = await store.send(add(NO_MUSIC, { songs: [song('Hello'), song('Bye')], title: 'Album' }));
    const [, bye] = music.entries[0].r.songs;
    const names = (one: Music) => one.last!.releases[0].songs.map(({ mp3Url }) => mp3Url.split('/').pop());
    const changed = edit(music, { songs: [song('Hello', 'new'), bye] });
    expect(names(await store.send(changed))).toEqual(['01-hello-2.mp3', '02-bye.mp3']);
    // The first songs are there, the list and the feed are not.
    const half = storage();
    const fresh = add(NO_MUSIC, { songs: [song('Hello')] });
    half.files.set(`${SITE}/music/hello/01-hello.mp3`, { file: new Blob(['Hello']), sum: await sumOf(new Blob(['Hello'])) });
    expect(names(await half.send(fresh))).toEqual(['01-hello.mp3']);
  });

  it('stops when a release with an address of its own finds another one there', async () => {
    const store = storage();
    await store.send(add(NO_MUSIC, { songs: [song('Hello')] }));
    const other = storage();
    const music = await other.send(add(NO_MUSIC, { songs: [song('Hello')] }));
    const send = keepOnline(music.last!, null, store.ask as never);
    await expect(send).rejects.toBeInstanceOf(KeepError);
    await expect(send).rejects.toMatchObject({ why: 'other' });
  });

  it.each([
    ['Small Hours', 'small-hours/small-hours.xml'], ['Vol. 1... (live)', 'vol-1-live/vol-1-live.xml'], ["Où est l’été_?", 'ou-est-l-ete/ou-est-l-ete.xml']
  ])('has only letters, digits and dashes: %s', async (title, file) => {
    const { last } = await storage().send(add(NO_MUSIC, { songs: [song(title)] }));
    expect(last!.releases[0].releaseFile).toBe(file);
  });

  it('is there for titles with no Latin letter, and each has its own', async () => {
    const store = storage();
    const music = await store.send(add(add(NO_MUSIC, { songs: [song('こんにちは')] }), { songs: [song('さようなら'), song('♥')], title: '夜' }));
    const [album, single] = music.last!.releases;
    expect(album.releaseFile).toMatch(/^album-[0-9a-f]{8}\/album-[0-9a-f]{8}\.xml$/);
    expect(single.releaseFile).toMatch(/^song-[0-9a-f]{8}\//);
    const urls = [...album.songs, ...single.songs].map(({ mp3Url }) => mp3Url.slice(SITE.length + 7));
    expect(new Set(urls).size).toBe(3);
    for (const url of urls) expect(url).toMatch(/^[a-z0-9-]+\/\d\d-song-[0-9a-f]{8}\.mp3$/);
  });
});

it('the feeds suggest the lowest amount, 1 sat', async () => {
  const store = storage();
  await store.send(add(NO_MUSIC, { songs: [song('Hello')] }));
  for (const file of ['hello/hello.xml', 'artist-page.xml']) {
    expect(await store.text(file)).toContain('suggested="0.00000001"');
    expect(new Set((await store.text(file)).match(/suggested="[^"]*"/g))).toEqual(new Set(['suggested="0.00000001"']));
  }
});
