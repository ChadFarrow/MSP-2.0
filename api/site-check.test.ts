import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_AGENT } from './_utils/userAgent';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const mockLookup = vi.fn();
const mockNs = vi.fn();
const mockCname = vi.fn();
vi.mock('node:dns/promises', () => ({
  lookup: (...args: unknown[]) => mockLookup(...args),
  Resolver: class {
    resolveNs = (name: string) => mockNs(name);
    resolveCname = (name: string) => mockCname(name);
  }
}));

type Page = { status?: number; headers?: Record<string, string>; html?: string };
/** Hosts that are not in the map do not answer. */
const serve = (map: Record<string, Page>) => mockFetch.mockImplementation(async (url: string) => {
  const page = map[new URL(url).hostname];
  if (!page) throw new Error('no answer');
  return new Response(page.status && page.status >= 300 && page.status < 400 ? null : page.html ?? '<html></html>', { status: page.status ?? 200, headers: page.headers });
});

let caller = 0;
async function ask(site: unknown, { method = 'GET', ip = `10.1.0.${caller += 1}` } = {}) {
  const { default: handler } = await import('./site-check');
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis(), setHeader: vi.fn().mockReturnThis() };
  await handler({ method, query: { site }, headers: { 'x-forwarded-for': ip } } as never, res as never);
  return { status: res.status.mock.calls.at(-1)?.[0], body: res.json.mock.calls.at(-1)?.[0] };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  mockNs.mockRejectedValue(new Error('ENODATA'));
  mockCname.mockRejectedValue(new Error('ENODATA'));
  serve({});
});

describe('GET /api/site-check', () => {
  it.each<[string, Page]>([
    ['Wix', { headers: { 'x-wix-request-id': '1' } }],
    ['Wix', { html: '<meta name="generator" content="Wix.com Website Builder"/>' }],
    ['Squarespace', { headers: { server: 'Squarespace' } }],
    ['Shopify', { headers: { 'powered-by': 'Shopify' } }],
    ['Bandzoogle', { html: '<link href="https://assets.bndzgl.com/a.css"><img src="https://images.zoogletools.com/x">' }],
    ['Weebly', { html: '<script src="//cdn2.editmysite.com/js/a.js"></script>' }],
    ['GoDaddy Website Builder', { html: '<meta name="generator" content="Starfield Technologies; Go Daddy Website Builder 8.0.0000"/>' }]
  ])('knows %s', async (builder, page) => {
    serve({ 'nora.example': page });
    expect((await ask('nora.example')).body).toEqual({ answers: true, builder, cloudflare: false });
  });

  it('knows a Bandcamp page on a name of the artist by its DNS', async () => {
    mockCname.mockImplementation(async (name: string) => (name === 'music.nora.example' ? ['dom.bandcamp.com'] : []));
    expect((await ask('music.nora.example')).body).toEqual({ answers: true, builder: 'Bandcamp', cloudflare: false });
  });

  it('does not take a player or a shop button in the page for the builder', async () => {
    serve({ 'nora.example': { headers: { server: 'Apache' }, html: '<iframe src="https://bandcamp.com/EmbeddedPlayer/"></iframe><script src="https://cdn.shopify.com/buy.js"></script><img src="https://static1.squarespace.com/a.png">' } });
    expect((await ask('nora.example')).body).toEqual({ answers: true, builder: null, cloudflare: false });
  });

  it('says that Cloudflare runs the name, from the name above it too', async () => {
    mockNs.mockImplementation(async (name: string) => { if (name !== 'nora.example') throw new Error('ENODATA'); return ['a.ns.cloudflare.com', 'b.ns.cloudflare.com']; });
    serve({ 'shop.nora.example': {} });
    expect((await ask('shop.nora.example')).body).toEqual({ answers: true, builder: null, cloudflare: true });
  });

  it('tries the name with and without www, and follows a redirect', async () => {
    serve({ 'www.nora.example': { headers: { server: 'Squarespace' } } });
    expect((await ask('nora.example')).body.builder).toBe('Squarespace');
    expect((await ask('www.nora.example')).body.builder).toBe('Squarespace');
    serve({ 'nora.example': { status: 301, headers: { location: 'https://nora.wixsite.com/home' } }, 'nora.wixsite.com': {} });
    expect((await ask('nora.example')).body.builder).toBe('Wix');
  });

  it('tells nothing about a private address, and never fetches it', async () => {
    mockLookup.mockResolvedValue([{ address: '169.254.169.254', family: 4 }]);
    expect(await ask('evil.example')).toEqual({ status: 200, body: { answers: false, builder: null, cloudflare: false } });
    expect(mockFetch).not.toHaveBeenCalled();
    mockLookup.mockImplementation(async (name: string) => [{ address: name === 'inside.example' ? '10.0.0.1' : '93.184.216.34', family: 4 }]);
    serve({ 'nora.example': { status: 302, headers: { location: 'http://inside.example/' } }, 'inside.example': { headers: { server: 'Squarespace' } } });
    expect((await ask('nora.example')).body).toEqual({ answers: false, builder: null, cloudflare: false });
  });

  it.each(['', 'localhost', '127.0.0.1', '10.0.0.1', '[::1]', 'nora.example/x', 'nora.example:8080', 'user@nora.example', 'a b.example', 'printer.local', ['nora.example']])('refuses %j', async site => {
    expect((await ask(site)).status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('takes GET only, names MSP, and has a limit of its own', async () => {
    expect((await ask('nora.example', { method: 'POST' })).status).toBe(405);
    serve({ 'nora.example': {} });
    for (let i = 0; i < 60; i += 1) await ask('nora.example', { ip: '10.9.9.9' });
    expect((await ask('nora.example', { ip: '10.9.9.9' })).status).toBe(429);
    expect(mockFetch.mock.calls.every(([, init]) => init.headers['User-Agent'] === USER_AGENT && init.redirect === 'manual')).toBe(true);
  });
});
