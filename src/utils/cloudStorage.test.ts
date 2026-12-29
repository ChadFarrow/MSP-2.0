import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { forgetStorage, isDirect, isFreeAddress, isOverFreeLimit, makeStorage, plainDomain, recallStorage, rememberStorage, type Sending, sendMusic, signInUrl, takeAnswer } from './cloudStorage';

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

  it('sends nothing when the artist says no', async () => {
    const put = vi.fn(async () => 201);
    await expect(sendMusic(async () => null, STORAGE, () => {}, { fetch: there(), put, wait, now })).rejects.toMatchObject({ why: 'stopped' });
    expect(put).not.toHaveBeenCalled();
  });

  it('sends each file with its key and its sum, and says how far it is', async () => {
    const seen: Sending[] = [];
    const put = vi.fn(async (_url: string, _file: Blob, _headers: Record<string, string>, part: (n: number) => void) => { part(0.5); return 201; });
    await sendMusic(async () => FILES, STORAGE, one => seen.push(one), { fetch: there(), put, wait, now });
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
    await sendMusic(async () => FILES, STORAGE, () => {}, { fetch: there({ [`${SITE}/music/a/01.mp3`]: sha('one song'), [`${SITE}/music/a.xml`]: sha('old feed') }), put, wait, now });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('waits for a new address, but not for ever', async () => {
    const put = vi.fn(async () => 201);
    const late = vi.fn(async () => { if (time < 500_000) throw new TypeError('no certificate'); return new Response(null, { status: 404 }); }) as unknown as typeof fetch;
    await sendMusic(async () => FILES, STORAGE, () => {}, { fetch: late, put, wait, now });
    expect(put).toHaveBeenCalledTimes(2);
    const never = vi.fn(async () => { throw new TypeError('no'); }) as unknown as typeof fetch;
    await expect(sendMusic(async () => FILES, STORAGE, () => {}, { fetch: never, put, wait, now })).rejects.toMatchObject({ why: 'address' });
  });

  it('gives a new key and a new program some seconds, then asks to sign in again', async () => {
    const answers = [401, 401, 201, 404, 404, 404, 404, 404, 201];
    await sendMusic(async () => FILES, STORAGE, () => {}, { fetch: there(), put: async () => answers.shift()!, wait, now });
    expect(answers).toEqual([]);
    await expect(sendMusic(async () => FILES, STORAGE, () => {}, { fetch: there(), put: async () => 401, wait, now })).rejects.toMatchObject({ why: 'connect' });
  });

  it('leaves a song where it is, and copies it only to another storage', async () => {
    const OLD = 'https://music.old.com';
    const stored = (at: string) => ({ path: 'music/a/01.mp3', label: 'First Light', file: { name: '01.mp3', size: 8, at } });
    const put = vi.fn(async () => 201);
    const asked: string[] = [];
    const world = (files: Record<string, string>) => vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url}`);
      const body = files[url];
      return body === undefined ? new Response(null, { status: 404 }) : new Response(init?.method === 'HEAD' ? null : body, { headers: { 'content-length': String(body.length) } });
    }) as unknown as typeof fetch;
    const here = `${SITE}/music/a/01.mp3`;
    const old = `${OLD}/music/a/01.mp3`;

    await sendMusic(async () => [stored(here)], STORAGE, () => {}, { fetch: world({ [here]: 'one song' }), put, wait, now });
    // The same storage at a new address.
    await sendMusic(async () => [stored(old)], STORAGE, () => {}, { fetch: world({ [here]: 'one song' }), put, wait, now });
    expect(put).not.toHaveBeenCalled();
    expect(asked.some(one => one.startsWith('GET'))).toBe(false);
    // Another account, where a different file can have the same name.
    const others: Record<string, string>[] = [{}, { [here]: 'other' }];
    for (const more of others) await sendMusic(async () => [stored(old)], STORAGE, () => {}, { fetch: world({ [old]: 'one song', ...more }), put, wait, now });
    expect(put.mock.calls).toEqual([1, 2].map(() => [here, expect.any(Blob), { authorization: 'Bearer k', 'x-sha256': sha('one song') }, expect.any(Function)]));
    await expect(sendMusic(async () => [stored(here)], STORAGE, () => {}, { fetch: world({}), put, wait, now })).rejects.toMatchObject({ why: 'gone', song: '“First Light”' });
    await expect(sendMusic(async () => [stored(old)], STORAGE, () => {}, { fetch: world({ [old]: 'half' }), put, wait, now })).rejects.toMatchObject({ why: 'upload' });
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('tries a broken upload again, four times at most', async () => {
    const answers = [0, 422, 500, 201, 201];
    await sendMusic(async () => FILES, STORAGE, () => {}, { fetch: there(), put: async () => answers.shift()!, wait, now });
    const put = vi.fn(async () => 0);
    await expect(sendMusic(async () => FILES, STORAGE, () => {}, { fetch: there(), put, wait, now })).rejects.toMatchObject({ why: 'upload' });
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

  it('lives through a refresh, in this tab only', () => {
    const storage = { site: 'https://music.nora.example', key: 'k'.repeat(43) };
    expect(recallStorage()).toBeNull();
    rememberStorage(storage, 5);
    expect(recallStorage()).toEqual({ storage, used: 5 });
    forgetStorage();
    expect(recallStorage()).toBeNull();
    // The key goes only to an address that MSP makes.
    for (const kept of ['{', 'null', '{}', JSON.stringify({ ...storage, used: '5' }), JSON.stringify({ ...storage, site: 'https://evil.example', used: 5 })]) {
      sessionStorage.setItem('msp2-signed-in', kept);
      expect(recallStorage(), kept).toBeNull();
    }
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('off'); }, removeItem: () => { throw new Error('off'); } });
    rememberStorage(storage, 5);
    forgetStorage();
    expect(recallStorage()).toBeNull();
  });

  it('remembers why the artist signs in, also when they stop there', async () => {
    for (const why of ['update', 'open', undefined] as const) {
      for (const says of ['code=c0de', 'error=access_denied']) {
        const asked = new URL(await signInUrl({ clientId: 'c1', scopes: 'a' }, 'music.nora.com', why)).searchParams;
        expect(asked.has('why')).toBe(false);
        search = `?${says}&state=${asked.get('state')}`;
        expect(takeAnswer()!.why).toBe(why);
      }
    }
  });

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

  it('brings the domain back that the artist typed', async () => {
    const asked = new URL(await signInUrl({ clientId: 'c1', scopes: 'a' }, 'nora.com')).searchParams;
    expect([...asked.values()].join()).not.toContain('nora');
    search = `?code=c0de&state=${asked.get('state')}`;
    expect(takeAnswer()).toMatchObject({ code: 'c0de', domain: 'nora.com' });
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
    expect(takeAnswer()).toEqual({ domain: '', problem: 'You stopped on the page of Cloudflare. Nothing changed there.' });
  });

  it('takes only an address of the storage from the server', async () => {
    const answer = { code: 'c', verifier: 'v', domain: 'nora.com' };
    const serve = (body: object, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
    serve({ site: SITE, key: 'k' });
    expect(await makeStorage(answer, 'Nora')).toEqual({ known: false, storage: { site: SITE, key: 'k' } });
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]!.body))).toMatchObject({ domain: 'nora.com' });
    serve({ site: 'https://music.nora.com', key: 'k', known: true });
    expect(await makeStorage(answer, 'Nora')).toEqual({ known: true, storage: { site: 'https://music.nora.com', key: 'k' } });
    for (const site of ['https://evil.example', 'http://music.nora.com', 'https://music.nora.com/x', 'https://music.nora.com@evil.example', 'https://music.com']) {
      serve({ site, key: 'k' });
      expect(await makeStorage(answer, 'Nora')).toHaveProperty('problem');
    }
    serve({ problem: 'r2-off' }, 422);
    expect(await makeStorage(answer, 'Nora')).toMatchObject({ problem: expect.stringContaining('Turn on R2') });
  });

  it('reads a domain as people type it', () => {
    expect(['yourband.com', ' https://www.YourBand.com/about?x=1 ', 'yourband.co.uk.', 'music.yourband.com'].map(plainDomain)).toEqual(['yourband.com', 'yourband.com', 'yourband.co.uk', 'music.yourband.com']);
    expect(['yourband', 'your band.com', 'a@b.com', 'x..com', 'http://', '1.2.3.4'].map(plainDomain)).toEqual([null, null, null, null, null, null]);
  });

  it('knows when MSP sends the files itself', () => {
    const own = 'https://music.nora.com';
    expect([[SITE, undefined], [own, own], [`${own}/music`, own], [own, undefined], ['https://nora.com', own], ['', '']].map(([site, cloud]) => isDirect(site!, cloud))).toEqual([true, true, true, false, false, false]);
  });

  it('knows its own free address', () => {
    expect([SITE, `${SITE}/music`, 'https://nora.example', `${SITE}.evil.example`, 'https://other.nora.workers.dev'].map(isFreeAddress)).toEqual([true, true, false, false, false]);
    expect([[SITE, 1], [SITE, 2], ['https://nora.example', 40]].map(([site, songs]) => isOverFreeLimit(site as string, songs as number))).toEqual([false, true, false]);
  });
});
