import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_AGENT } from './_utils/userAgent';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);
const mockLookup = vi.fn();
const mockNs = vi.fn();
vi.mock('node:dns/promises', () => ({ lookup: (...args: unknown[]) => mockLookup(...args), Resolver: class { resolveNs = (name: string) => mockNs(name); cancel() {} } }));

const PAY = JSON.stringify({ tag: 'payRequest', callback: 'https://wallet.example/pay', minSendable: 1000, maxSendable: 1000000, metadata: '[]' });
const answer = (status: number, body = '', headers: Record<string, string> = {}) =>
  mockFetch.mockImplementationOnce(async () => new Response(status >= 300 && status < 400 ? null : body, { status, headers }));

let caller = 0;
async function ask(query: Record<string, unknown>, { method = 'GET', ip = `10.2.0.${caller += 1}` } = {}) {
  const { default: handler } = await import('./support-check');
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis(), setHeader: vi.fn().mockReturnThis() };
  await handler({ method, query, headers: { 'x-forwarded-for': ip } } as never, res as never);
  return { status: res.status.mock.calls.at(-1)?.[0], body: res.json.mock.calls.at(-1)?.[0] };
}

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockRejectedValue(new Error('no answer'));
  mockLookup.mockReset();
  mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
});

describe('GET /api/support-check for a Lightning address', () => {
  it('asks the wallet service as a wallet does, and never for an invoice', async () => {
    answer(200, PAY);
    expect((await ask({ address: ' Nora@Wallet.example ' })).body).toEqual({ found: 'yes' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe('https://wallet.example/.well-known/lnurlp/nora');
    expect(mockFetch.mock.calls[0][1].headers['User-Agent']).toBe(USER_AGENT);
  });

  it.each<[string, number, string, string]>([
    ['Alby', 404, '<!doctype html>', 'no'],
    ['Strike, Fountain, Blink', 200, '{"status":"ERROR","reason":"invalid username"}', 'no'],
    ['Coinos', 500, 'User nora not found', 'no'],
    ['a service that is down', 500, '<h1>Error</h1>', 'unknown'],
    ['a service that is down, in JSON', 503, '{"status":"ERROR"}', 'unknown'],
    ['a website that shows its front page for everything', 200, '<!doctype html>', 'unknown'],
    ['another kind of answer', 200, '{"tag":"withdrawRequest","callback":"https://a.example"}', 'unknown'],
    ['no answer to use', 200, 'null', 'unknown']
  ])('%s: %i', async (_who, status, body, found) => {
    answer(status, body);
    expect((await ask({ address: 'nora@wallet.example' })).body).toEqual({ found });
  });

  it('says no for a domain that does not exist, and the same for a private one', async () => {
    mockLookup.mockRejectedValueOnce(new Error('ENOTFOUND'));
    expect((await ask({ address: 'nora@walet.example' })).body).toEqual({ found: 'no' });
    mockLookup.mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }]);
    expect((await ask({ address: 'nora@inside.example' })).body).toEqual({ found: 'no' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['nora', 'nora@', '@a.example', 'a@b@c.example', 'no/ra@a.example', 'nora@a.example/x', 'nora@a.example:81', 'nora@127.0.0.1', '../x@a.example', 'nora?x@a.example'])('refuses %s', async address => {
    expect((await ask({ address })).status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('GET /api/support-check for a domain', () => {
  const CLOUDFLARE = ['fiona.ns.cloudflare.com', 'rodrigo.ns.cloudflare.com'];
  const world = (names: Record<string, string[] | string>) => mockNs.mockImplementation(async (name: string) => {
    const said = names[name] ?? 'ENOTFOUND';
    if (typeof said === 'string') throw Object.assign(new Error(said), { code: said });
    return said;
  });

  it.each<[string, string, Record<string, string[] | string>, string]>([
    ['at Cloudflare', 'zxq-7.band', { 'zxq-7.band': CLOUDFLARE }, 'yes'],
    ['at another company', 'nora.example', { 'nora.example': ['ns1.registrar.example'] }, 'elsewhere'],
    ['not there', 'noraa.example', { example: ['a.example'] }, 'no'],
    ['a typo above which a shared ending stands', 'noraa.co.uk', { 'co.uk': ['dns1.nic.uk'] }, 'no'],
    ['a new name below a domain at Cloudflare', 'music.nora.example', { 'nora.example': CLOUDFLARE }, 'yes'],
    ['a name in use below a domain at Cloudflare', 'shop.nora.example', { 'shop.nora.example': 'ENODATA', 'nora.example': CLOUDFLARE }, 'yes'],
    ['a name in use below a domain elsewhere', 'shop.nora.example', { 'shop.nora.example': 'ENODATA', 'nora.example': ['ns1.registrar.example'] }, 'elsewhere'],
    ['a server that only looks like Cloudflare', 'nora.example', { 'nora.example': ['a.ns.cloudflare.com.evil.example'] }, 'elsewhere'],
    ['no answer', 'nora.example', { 'nora.example': 'ETIMEOUT' }, 'unknown']
  ])('%s: %s', async (_what, domain, names, found) => {
    world(names);
    expect(await ask({ domain })).toEqual({ status: 200, body: { found } });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['', 'nora', '127.0.0.1', 'nora.example/x', 'nora.example:81', '-a.example', ['nora.example', 'b.example']])('refuses %s', async domain => {
    world({});
    mockNs.mockClear();
    expect((await ask({ domain })).status).toBe(400);
    expect(mockNs).not.toHaveBeenCalled();
  });
});

describe('GET /api/support-check for a page', () => {
  it.each<[string, number, string]>([
    ['https://www.patreon.com/nora', 200, 'yes'],
    ['https://www.patreon.com/nora', 404, 'no'],
    ['https://nora.example/', 200, 'yes'],
    ['https://ko-fi.com/nora', 403, 'unknown'],
    ['https://nora.example/tips', 503, 'unknown'],
    // PayPal has a page for every name.
    ['https://www.paypal.com/paypalme/nora', 200, 'unknown'],
    ['https://paypal.me/nora', 404, 'no']
  ])('%s with %i: %s', async (url, status, found) => {
    answer(status);
    expect((await ask({ url })).body).toEqual({ found });
  });

  it.each([
    ['https://nora.bandcamp.com/', 'https://bandcamp.com/signup?new_domain=nora', 'no'],
    ['https://a.example/nora', 'https://a.example/', 'unknown'],
    ['https://a.example/nora', 'https://a.example/login?next=nora', 'unknown'],
    ['https://a.example/', 'https://a.example/en', 'yes'],
    ['https://a.example/nora', 'https://www.a.example/c/nora', 'yes']
  ])('%s that leads to %s: %s', async (url, location, found) => {
    answer(302, '', { location });
    answer(200);
    expect((await ask({ url })).body).toEqual({ found });
  });

  it('does not follow into a private address', async () => {
    answer(302, '', { location: 'http://169.254.169.254/latest' });
    expect((await ask({ url: 'https://a.example/x' })).body).toEqual({ found: 'unknown' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('gives nothing but the one word', async () => {
    answer(200, 'secret text', { 'x-secret': '1' });
    expect(JSON.stringify((await ask({ url: 'https://a.example/x' })).body)).toBe('{"found":"yes"}');
  });

  it.each([{}, { url: 'ftp://a.example/x' }, { url: 'https://me:pw@a.example/' }, { url: 'no' }, { url: ['https://a.example'] }, { url: 'https://a.example', address: 'a@a.example' }])('refuses %o', async query => {
    expect((await ask(query)).status).toBe(400);
  });
});

it('takes only GET, and not without end', async () => {
  expect((await ask({ url: 'https://a.example' }, { method: 'POST' })).status).toBe(405);
  let last;
  for (let i = 0; i < 121; i += 1) last = await ask({ url: 'https://a.example' }, { ip: '10.9.9.9' });
  expect(last?.status).toBe(429);
});
