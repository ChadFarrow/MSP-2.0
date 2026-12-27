import { afterEach, expect, it, vi } from 'vitest';
import { isInApps, isInAppsAt } from './inApps';

afterEach(() => vi.unstubAllGlobals());

it.each<[string, () => unknown, boolean | null]>([
  ['there', () => new Response('{"feeds":[{"id":7,"podcastGuid":"g-1"}]}'), true],
  ['not there: Podcast Index gives one empty feed', () => new Response('{"feeds":[{}]}'), false],
  ['another feed', () => new Response('{"feeds":[{"id":7,"podcastGuid":"g-2"}]}'), false],
  ['too many questions', () => new Response('{"error":"x"}', { status: 429 }), null],
  ['no answer to use', () => new Response('<html>'), null],
  ['offline', () => { throw new Error('offline'); }, null]
])('%s', async (_name, answer, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
  expect(await isInApps('g-1')).toBe(expected);
});

it('knows an address only when the entry has it now, not when it had it before', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"feeds":[{"id":7,"url":"https://music.nora.com/music/a.xml"}]}')));
  expect(await isInAppsAt('https://music.nora.com/music/a.xml')).toBe(true);
  expect(await isInAppsAt('https://msp-music.nora.workers.dev/music/a.xml')).toBe(false);
});
