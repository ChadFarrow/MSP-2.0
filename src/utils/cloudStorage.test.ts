import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { isFreeAddress, isOverFreeLimit, makeStorage, sendMusic, signInUrl, takeAnswer, type Sending } from './cloudStorage';

const SITE = 'https://msp-music.nora.workers.dev';
const STORAGE = { site: SITE, key: 'k' };
const file = (path: string, words: string) => ({ path, label: path, file: new Blob([words]) });
const FILES = [file('music/a/01.mp3', 'one song'), file('music/a.xml', 'feed')];
const sha = (words: string) => createHash('sha256').update(words).digest('hex');

describe('sendMusic', () => {
  let time = 0;
  const wait = async (ms: number) => { time += ms; };
  const now = () => time;
  const there = (sums: Record<string, string> = {}) => vi.fn(async (url: string) => new Response(null, { headers: { 'x-sha256': sums[url] ?? '' } })) as unknown as typeof fetch;
  beforeEach(() => { time = 0; });

  it('sends each file with its key and its sum, and says how far it is', async () => {
    const seen: Sending[] = [];
    const put = vi.fn(async (_url: string, _file: Blob, _headers: Record<string, string>, part: (n: number) => void) => { part(0.5); return 201; });
    await sendMusic(FILES, STORAGE, one => seen.push(one), { fetch: there(), put, wait, now });
    expect(put.mock.calls.map(([url, , headers]) => [url, headers])).toEqual([
      [`${SITE}/music/a/01.mp3`, { authorization: 'Bearer k', 'x-sha256': sha('one song') }],
      [`${SITE}/music/a.xml`, { authorization: 'Bearer k', 'x-sha256': sha('feed') }]
    ]);
    expect(seen[0].now).toBeNull();
    const all = seen.map(one => one.all);
    expect(all).toEqual([...all].sort((a, b) => a - b));
    expect(seen.at(-1)).toEqual({ now: 1, part: 1, all: 1 });
  });

  it('does not send again what is there already', async () => {
    const put = vi.fn(async () => 201);
    await sendMusic(FILES, STORAGE, () => {}, { fetch: there({ [`${SITE}/music/a/01.mp3`]: sha('one song'), [`${SITE}/music/a.xml`]: sha('old feed') }), put, wait, now });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('waits for a new address, but not for ever', async () => {
    const put = vi.fn(async () => 201);
    const late = vi.fn(async () => { if (time < 120_000) throw new TypeError('no certificate'); return new Response(null, { status: 404 }); }) as unknown as typeof fetch;
    await sendMusic(FILES, STORAGE, () => {}, { fetch: late, put, wait, now });
    expect(put).toHaveBeenCalledTimes(2);
    const never = vi.fn(async () => { throw new TypeError('no'); }) as unknown as typeof fetch;
    await expect(sendMusic(FILES, STORAGE, () => {}, { fetch: never, put, wait, now })).rejects.toMatchObject({ why: 'address' });
  });

  it('gives a new key some seconds, then asks to connect again', async () => {
    const answers = [401, 401, 201, 201];
    await sendMusic(FILES, STORAGE, () => {}, { fetch: there(), put: async () => answers.shift()!, wait, now });
    expect(answers).toEqual([]);
    await expect(sendMusic(FILES, STORAGE, () => {}, { fetch: there(), put: async () => 401, wait, now })).rejects.toMatchObject({ why: 'connect' });
  });

  it('tries a broken upload again, four times at most', async () => {
    const answers = [0, 422, 500, 201, 201];
    await sendMusic(FILES, STORAGE, () => {}, { fetch: there(), put: async () => answers.shift()!, wait, now });
    const put = vi.fn(async () => 0);
    await expect(sendMusic(FILES, STORAGE, () => {}, { fetch: there(), put, wait, now })).rejects.toMatchObject({ why: 'upload' });
    expect(put).toHaveBeenCalledTimes(4);
  });
});

describe('the sign-in', () => {
  let search = '';
  const replaceState = vi.fn();
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    vi.stubGlobal('window', { location: { origin: 'https://musicsideproject.com', pathname: '/add', hash: '', get search() { return search; } }, history: { replaceState } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const begin = async () => new URL(await signInUrl({ clientId: 'c1', scopes: 'a b' })).searchParams;

  it('comes back with the proof that this browser asked, one time only', async () => {
    const asked = await begin();
    expect(Object.fromEntries(asked)).toMatchObject({ client_id: 'c1', redirect_uri: 'https://musicsideproject.com/add', scope: 'a b', code_challenge_method: 'S256' });
    search = `?code=c0de&state=${asked.get('state')}`;
    const answer = takeAnswer() as { code: string; verifier: string };
    expect(answer.code).toBe('c0de');
    expect(createHash('sha256').update(answer.verifier).digest('base64url')).toBe(asked.get('code_challenge'));
    expect(replaceState).toHaveBeenCalledWith(null, '', '/add');
    expect(takeAnswer()).toMatchObject({ problem: expect.any(String) });
  });

  it('takes no answer that it did not ask for', async () => {
    await begin();
    search = '?code=c0de&state=other';
    expect(takeAnswer()).toMatchObject({ problem: expect.any(String) });
    search = '?r';
    expect(takeAnswer()).toBeNull();
  });

  it('says that the artist stopped at Cloudflare', async () => {
    search = `?error=access_denied&state=${(await begin()).get('state')}`;
    expect(takeAnswer()).toEqual({ problem: 'You stopped on the page of Cloudflare. Nothing changed there.' });
  });

  it('takes only an address of the storage from the server', async () => {
    const answer = { code: 'c', verifier: 'v' };
    const serve = (body: object, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
    serve({ site: SITE, key: 'k' });
    expect(await makeStorage(answer, 'Nora')).toEqual({ storage: { site: SITE, key: 'k' } });
    serve({ site: 'https://evil.example', key: 'k' });
    expect(await makeStorage(answer, 'Nora')).toHaveProperty('problem');
    serve({ problem: 'r2-off' }, 422);
    expect(await makeStorage(answer, 'Nora')).toMatchObject({ problem: expect.stringContaining('Turn on R2') });
  });

  it('knows its own free address', () => {
    expect([SITE, `${SITE}/music`, 'https://nora.example', `${SITE}.evil.example`, 'https://other.nora.workers.dev'].map(isFreeAddress)).toEqual([true, true, false, false, false]);
    expect([[SITE, 1], [SITE, 2], ['https://nora.example', 40]].map(([site, songs]) => isOverFreeLimit(site as string, songs as number))).toEqual([false, true, false]);
  });
});
