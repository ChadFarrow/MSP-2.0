import { beforeEach, describe, expect, it, vi } from 'vitest';
import handler from './storage-connect';
import { USER_AGENT } from './_utils/userAgent';

vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);
vi.spyOn(console, 'error').mockImplementation(() => {});

const ACCOUNT = 'a'.repeat(32);
const TOKEN = 'token-of-the-artist';
const ok = (result: unknown) => new Response(JSON.stringify({ success: true, result }));
const bad = (status: number, code: number) => new Response(JSON.stringify({ success: false, errors: [{ code, message: 'x' }] }), { status });
type Answers = Record<string, () => Response>;
const START: Answers = {
  'POST /oauth2/token': () => new Response(JSON.stringify({ access_token: TOKEN })),
  'POST /oauth2/revoke': () => new Response('{}'),
  'GET /accounts': () => ok([{ id: ACCOUNT }]),
  'GET /r2/buckets': () => ok({ buckets: [] }),
  'POST /r2/buckets': () => ok({}),
  'GET /workers/scripts': () => ok([]),
  'PUT /workers/scripts/msp-music': () => ok({}),
  'GET /workers/subdomain': () => bad(404, 10007),
  'PUT /workers/subdomain': () => ok({ subdomain: 'nora' }),
  'POST /workers/scripts/msp-music/subdomain': () => ok({ enabled: true }),
  'GET /workers/domains': () => ok([]),
  'PUT /workers/domains': () => ok({})
};
let calls: { at: string; init: RequestInit }[];
const serve = (change: Answers = {}) => {
  const answers = { ...START, ...change };
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    const at = `${init.method} ${pathname.replace('/client/v4', '').replace(`/accounts/${ACCOUNT}`, '')}`;
    calls.push({ at, init });
    if (!answers[at]) throw new Error(`not expected: ${at}`);
    return answers[at]();
  });
};
let ip = 0;
async function call(method: string, body?: unknown) {
  const res = { statusCode: 0, body: null as unknown, setHeader: vi.fn(), status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { this.body = value; return this; } };
  ip += 1;
  await handler({ method, body, headers: { 'x-forwarded-for': `10.0.0.${ip}` }, socket: {}, query: {} } as never, res as never);
  return res;
}
const GOOD = { code: 'c0de', verifier: 'v'.repeat(43), redirect: 'https://musicsideproject.com/add', artist: 'Nóra & the Band' };
const made = () => calls.map(({ at }) => at);

beforeEach(() => { calls = []; vi.stubEnv('CLOUDFLARE_CLIENT_ID', 'client-1'); serve(); });

describe('/api/storage-connect', () => {
  it('tells the client id, or null when it is not set up', async () => {
    expect((await call('GET')).body).toMatchObject({ clientId: 'client-1' });
    vi.stubEnv('CLOUDFLARE_CLIENT_ID', '');
    expect((await call('GET')).body).toMatchObject({ clientId: null });
    expect((await call('POST', GOOD)).statusCode).toBe(404);
    expect(calls).toEqual([]);
  });

  it('makes the storage, ends the sign-in, and never gives the token away', async () => {
    const res = await call('POST', GOOD);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ site: 'https://msp-music.nora.workers.dev', key: expect.stringMatching(/^[\w-]{43}$/), known: false });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(made()).toContain('POST /r2/buckets');
    expect(made().at(-1)).toBe('POST /oauth2/revoke');
    expect(String(calls.at(-1)!.init.body)).toContain(TOKEN);
    expect(calls.every(({ init }) => (init.headers as Record<string, string>)['User-Agent'] === USER_AGENT)).toBe(true);
    // The name of the artist, in letters that an address can have.
    expect(JSON.parse(String(calls.find(({ at }) => at === 'PUT /workers/subdomain')!.init.body))).toEqual({ subdomain: 'nora-the-band' });
    const form = calls.find(({ at }) => at.startsWith('PUT /workers/scripts'))!.init.body as FormData;
    const { bindings } = JSON.parse(await (form.get('metadata') as Blob).text()) as { bindings: { name: string; text?: string; bucket_name?: string }[] };
    expect(bindings).toContainEqual({ type: 'r2_bucket', name: 'MUSIC', bucket_name: 'msp-music' });
    expect(bindings.find(({ name }) => name === 'UPLOAD_KEY')!.text).toBe((res.body as { key: string }).key);
    const until = Number(bindings.find(({ name }) => name === 'UPLOAD_UNTIL')!.text) - Date.now();
    expect(until).toBeGreaterThan(11 * 3600_000);
    expect(until).toBeLessThanOrEqual(12 * 3600_000);
  });

  it('finds the storage of the last time, and gives a new key', async () => {
    serve({
      'GET /r2/buckets': () => ok({ buckets: [{ name: 'msp-music' }] }),
      'GET /workers/scripts': () => ok([{ id: 'other' }, { id: 'msp-music' }]),
      'GET /workers/scripts/msp-music/settings': () => ok({ bindings: [{ type: 'r2_bucket', name: 'MUSIC', bucket_name: 'msp-music' }] }),
      'GET /workers/subdomain': () => ok({ subdomain: 'mine' })
    });
    for (const open of [undefined, true]) expect((await call('POST', { ...GOOD, open })).body).toMatchObject({ site: 'https://msp-music.mine.workers.dev', known: true });
    expect(made()).not.toContain('POST /r2/buckets');
    expect(made()).not.toContain('PUT /workers/subdomain');
  });

  it('knows an empty storage, which a wrong domain leaves behind', async () => {
    const again: Answers = {
      'GET /r2/buckets': () => ok({ buckets: [{ name: 'msp-music' }] }),
      'GET /workers/scripts': () => ok([{ id: 'msp-music' }]),
      'GET /workers/scripts/msp-music/settings': () => ok({ bindings: [{ type: 'r2_bucket', name: 'MUSIC', bucket_name: 'msp-music' }] })
    };
    const list = 'GET /r2/buckets/msp-music/objects';
    const known = async (answer: () => Response, open?: true) => {
      serve({ ...again, [list]: answer });
      return ((await call('POST', { ...GOOD, domain: 'nora.example', open })).body as { known: boolean }).known;
    };
    expect(await known(() => ok([]))).toBe(false);
    expect(String(mockFetch.mock.calls.map(([url]) => url).find(url => url.includes('/objects')))).toContain('prefix=msp/msp-catalog.json');
    expect(await known(() => ok([{ key: 'msp/msp-catalog.json' }]))).toBe(true);
    // No answer to use: the page looks at the storage itself. It also does for an artist who comes back.
    expect(await known(() => bad(500, 1))).toBe(true);
    expect(await known(() => ok(null))).toBe(true);
    expect(await known(() => ok([]), true)).toBe(true);
  });

  it('makes nothing for an artist who only comes back, when MSP was never there', async () => {
    const res = await call('POST', { ...GOOD, open: true });
    expect(res.statusCode).toBe(422);
    expect(res.body).toEqual({ problem: 'nothing' });
    expect(made().filter(at => !at.startsWith('GET ') && !at.includes('/oauth2/'))).toEqual([]);
    expect(made().at(-1)).toBe('POST /oauth2/revoke');
  });

  describe('a storage with the same name and no program of MSP', () => {
    const files = (music: number, msp: number): Answers => ({
      'GET /r2/buckets': () => ok({ buckets: [{ name: 'msp-music' }] }),
      'GET /r2/buckets/msp-music/objects': () => ok(Array(calls.filter(({ at }) => at.endsWith('/objects')).length === 1 ? music : msp).fill({ key: 'x' }))
    });

    it('stays private when it has music that MSP did not put there', async () => {
      serve(files(1, 0));
      expect((await call('POST', GOOD)).body).toEqual({ problem: 'name-taken' });
      expect(made().some(at => at.startsWith('PUT'))).toBe(false);
      expect(made().at(-1)).toBe('POST /oauth2/revoke');
    });

    it.each([[0, 0], [1, 1]])('is used when it is empty, or has the list of MSP (%i, %i)', async (music, msp) => {
      serve(files(music, msp));
      expect((await call('POST', GOOD)).statusCode).toBe(200);
    });
  });

  it('ends the sign-in at the second try, and writes in the log when it does not end', async () => {
    let tries = 0;
    serve({ 'POST /oauth2/revoke': () => new Response('{}', { status: ++tries === 1 ? 503 : 200 }) });
    vi.mocked(console.error).mockClear();
    expect((await call('POST', GOOD)).statusCode).toBe(200);
    expect([tries, vi.mocked(console.error).mock.calls.length]).toEqual([2, 0]);
    serve({ 'POST /oauth2/revoke': () => new Response('{}', { status: 503 }) });
    await call('POST', GOOD);
    const line = vi.mocked(console.error).mock.calls.at(-1)!.join(' ');
    expect(line).toContain('did not end: 503');
    expect(line).not.toContain(TOKEN);
  });

  it('takes another name when another artist has it', async () => {
    let asked = 0;
    serve({ 'PUT /workers/subdomain': () => (++asked === 1 ? bad(409, 10031) : ok({ subdomain: 'nora-the-band-1a2b3c' })) });
    expect((await call('POST', GOOD)).body).toMatchObject({ site: 'https://msp-music.nora-the-band-1a2b3c.workers.dev' });
  });

  it.each([
    ['r2-off', { 'GET /r2/buckets': () => bad(403, 10042) }],
    ['accounts', { 'GET /accounts': () => ok([{ id: ACCOUNT }, { id: 'b'.repeat(32) }]) }],
    ['no-account', { 'GET /accounts': () => ok([]) }],
    ['email', { 'PUT /workers/scripts/msp-music': () => bad(403, 10034) }],
    ['name-taken', { 'GET /workers/scripts': () => ok([{ id: 'msp-music' }]), 'GET /workers/scripts/msp-music/settings': () => ok({ bindings: [] }) }],
    ['refused', { 'PUT /workers/scripts/msp-music': () => bad(403, 0) }]
  ] as [string, Answers][])('says "%s", writes no program over another one, and ends the sign-in', async (problem, change) => {
    serve(change);
    const res = await call('POST', GOOD);
    expect([res.statusCode, res.body]).toEqual([422, { problem }]);
    expect(made().at(-1)).toBe('POST /oauth2/revoke');
    if (problem === 'name-taken') expect(made().some(at => at.startsWith('PUT'))).toBe(false);
    if (problem === 'accounts') expect(made()).toHaveLength(3);
  });

  describe('the domain of the artist', () => {
    const asked = () => calls.filter(({ at }) => at === 'PUT /workers/domains').map(({ init }) => JSON.parse(String(init.body)));
    const has = (...hostnames: string[]) => ({ 'GET /workers/domains': () => ok(hostnames.map(hostname => ({ hostname, service: 'msp-music' }))) });

    it('gets a name in front of it, and nothing there is replaced', async () => {
      expect((await call('POST', { ...GOOD, domain: 'nora.com' })).body).toMatchObject({ site: 'https://music.nora.com' });
      expect(asked()).toEqual([{ hostname: 'music.nora.com', service: 'msp-music', override_existing_origin: false, override_existing_dns_record: false }]);
      expect(made().at(-1)).toBe('POST /oauth2/revoke');
    });

    it.each([[409, 100116], [400, 100117]])('takes the other name when the first one is in use (%i, %i)', async (status, code) => {
      let tries = 0;
      serve({ 'PUT /workers/domains': () => (++tries === 1 ? bad(status, code) : ok({})) });
      expect((await call('POST', { ...GOOD, domain: 'nora.com' })).body).toMatchObject({ site: 'https://msp-music.nora.com' });
    });

    it('is not made again, and is found without a question', async () => {
      serve(has('music.nora.com'));
      for (const domain of ['nora.com', 'music.nora.com', '', undefined]) {
        expect((await call('POST', { ...GOOD, domain })).body).toMatchObject({ site: 'https://music.nora.com' });
      }
      expect(asked()).toEqual([]);
    });

    const there: Answers = {
      'GET /workers/scripts': () => ok([{ id: 'msp-music' }]),
      'GET /workers/scripts/msp-music/settings': () => ok({ bindings: [{ type: 'r2_bucket', name: 'MUSIC', bucket_name: 'msp-music' }] })
    };
    /** Where each program that MSP wrote sends the free address. */
    const homes = () => Promise.all(calls.filter(({ at }) => at === 'PUT /workers/scripts/msp-music').map(async ({ init }) => {
      const { bindings } = JSON.parse(await ((init.body as FormData).get('metadata') as Blob).text()) as { bindings: { name: string; type: string; text?: string }[] };
      return bindings.find(({ name }) => name === 'HOME')?.text;
    }));

    it('gets the free address, also from a program that MSP made before', async () => {
      await call('POST', { ...GOOD, domain: 'nora.com' });
      expect(await homes()).toEqual([undefined, 'music.nora.com']);
      calls = [];
      serve(there);
      await call('POST', { ...GOOD, domain: 'nora.com' });
      expect(await homes()).toEqual(['music.nora.com']);
    });

    it('keeps the free address when the artist types nothing the next time', async () => {
      serve({ ...there, ...has('music.nora.com') });
      await call('POST', GOOD);
      expect(await homes()).toEqual(['music.nora.com']);
    });

    it('leaves the free address alone without a domain, and when Cloudflare names something that is none', async () => {
      await call('POST', GOOD);
      serve(has('music.nora.com/x?'));
      await call('POST', GOOD);
      expect(await homes()).toEqual([undefined, undefined, undefined]);
    });

    it('leaves the program as it is when the new domain does not work', async () => {
      serve({ ...there, ...has('music.nora.com'), 'PUT /workers/domains': () => bad(409, 100116) });
      expect((await call('POST', { ...GOOD, domain: 'other.com' })).body).toEqual({ problem: 'domain-taken' });
      expect(await homes()).toEqual([]);
    });

    it('is not the address of another program', async () => {
      serve({ 'GET /workers/domains': () => ok([{ hostname: 'shop.nora.com', service: 'shop' }]) });
      expect((await call('POST', GOOD)).body).toMatchObject({ site: 'https://msp-music.nora.workers.dev' });
    });

    it('comes back whole after it was taken away', async () => {
      expect((await call('POST', { ...GOOD, domain: 'music.nora.com' })).body).toMatchObject({ site: 'https://music.nora.com' });
    });

    it.each([
      ['no-domain', () => bad(400, 100113)],
      ['domain-taken', () => bad(409, 100116)],
      ['refused', () => bad(500, 1)]
    ] as [string, () => Response][])('says "%s", and ends the sign-in', async (problem, answer) => {
      serve({ 'PUT /workers/domains': answer });
      const res = await call('POST', { ...GOOD, domain: 'nora.com' });
      expect([res.statusCode, res.body]).toEqual([422, { problem }]);
      expect(made().at(-1)).toBe('POST /oauth2/revoke');
    });

    it.each(['nora', 'https://nora.com', 'nora.com/x', 'Nora.com', '-a.com', 'a b.com', 5])('is a plain name: not %s', async domain => {
      expect((await call('POST', { ...GOOD, domain })).statusCode).toBe(400);
      expect(calls).toEqual([]);
    });
  });

  it('says that an old sign-in is too old', async () => {
    serve({ 'POST /oauth2/token': () => new Response('{"error":"invalid_grant"}', { status: 400 }) });
    expect((await call('POST', GOOD)).body).toEqual({ problem: 'expired' });
    expect(made()).toEqual(['POST /oauth2/token']);
  });

  it('writes no account number in the log', async () => {
    serve({ 'PUT /workers/scripts/msp-music': () => bad(500, 1) });
    await call('POST', GOOD);
    const line = vi.mocked(console.error).mock.calls.at(-1)!.join(' ');
    expect(line).toContain('<account>');
    expect(line).not.toContain(ACCOUNT);
    expect(line).not.toContain(TOKEN);
  });

  it.each([{}, null, { ...GOOD, code: '' }, { ...GOOD, verifier: 'short' }, { ...GOOD, redirect: 5 }, { ...GOOD, artist: 'x'.repeat(301) }])('refuses a wrong request', async body => {
    expect((await call('POST', body)).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });
});
