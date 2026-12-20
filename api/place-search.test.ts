import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { USER_AGENT } from './_utils/userAgent';
import { __resetRateLimiterForTests } from './_utils/rateLimiter';
import { toPlaceMatch, toPlaceMatches, placeSearchUrl, placeSearchLanguage, DEFAULT_PLACE_SEARCH_URL } from './_utils/placeSearch';
import handler, { __resetPlaceSearchForTests } from './place-search';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// Trimmed real Nominatim answers (format=jsonv2, addressdetails=1), 2026-12-20.
const ESSEX = {
  osm_type: 'relation', osm_id: 62162, lat: '51.7704679', lon: '0.4646698', name: 'Essex', addresstype: 'county',
  display_name: 'Essex, England, United Kingdom',
  address: { county: 'Essex', state: 'England', country: 'United Kingdom', country_code: 'gb' },
};
const ZIP_NASHVILLE = {
  osm_type: null, osm_id: null, lat: '36.1563491', lon: '-86.7872138', name: '37203', addresstype: 'postcode',
  display_name: '37203, Nashville, Davidson County, Middle Tennessee, Tennessee, United States',
  address: { postcode: '37203', city: 'Nashville', county: 'Davidson County', region: 'Middle Tennessee', state: 'Tennessee', country: 'United States', country_code: 'us' },
};
const ZIP_UKRAINE = {
  osm_type: null, osm_id: null, lat: '50.36', lon: '33.26', name: '37203', addresstype: 'postcode',
  display_name: '37203, Lokhvytsia, Myrhorod Raion, Poltava Oblast, Ukraine',
  address: { postcode: '37203', municipality: 'Lokhvytsia', district: 'Myrhorod Raion', state: 'Poltava Oblast', country: 'Ukraine', country_code: 'ua' },
};
const ZIP_SEOUL = {
  osm_type: null, osm_id: null, lat: '37.63', lon: '127.02', name: '01002', addresstype: 'postcode',
  display_name: '01002, Gangbuk-gu, Seoul, South Korea',
  address: { postcode: '01002', borough: 'Gangbuk-gu', city: 'Seoul', country: 'South Korea', country_code: 'kr' },
};
const HOUSE = {
  osm_type: 'way', osm_id: 459933823, lat: '39.49', lon: '-117.07', name: '', addresstype: 'place',
  display_name: '123, Main Street, Austin, Lander County, Nevada, 89310, United States',
  address: { house_number: '123', road: 'Main Street', village: 'Austin', state: 'Nevada', country: 'United States', country_code: 'us' },
};
const OFFICE = { ...ESSEX, osm_id: 1879842, name: '10 Downing Street', addresstype: 'office', display_name: '10 Downing Street, London, United Kingdom' };
const TENNESSEE = {
  osm_type: 'relation', osm_id: 161838, lat: '35.7730076', lon: '-86.2820081', name: 'Tennessee', addresstype: 'state',
  display_name: 'Tennessee, United States', address: { state: 'Tennessee', country: 'United States', country_code: 'us' },
};

function createMockReqRes(query: Record<string, string | undefined>, headers: Record<string, string> = {}, method = 'GET') {
  const req = { method, query, body: undefined, headers } as never;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
  };
  return { req, res };
}

async function ask(query: Record<string, string | undefined>, headers: Record<string, string> = {}) {
  const { req, res } = createMockReqRes(query, { 'x-forwarded-for': '203.0.113.9', ...headers });
  await handler(req, res as never);
  return { status: res.status.mock.calls.at(-1)?.[0], body: res.json.mock.calls.at(-1)?.[0], res };
}

const answer = (data: unknown, status = 200) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });

describe('toPlaceMatch', () => {
  it('maps a place, with the country apart', () => {
    expect(toPlaceMatch(ESSEX)).toEqual({
      label: 'Essex, England', countryName: 'United Kingdom', name: 'Essex',
      geo: 'geo:51.7704679,0.4646698', osm: 'R62162', country: 'GB',
    });
    expect(toPlaceMatch(TENNESSEE)).toMatchObject({ label: 'Tennessee', countryName: 'United States', osm: 'R161838', country: 'US' });
  });

  it('writes a zip code as its town, with no OSM ID and a rounded point', () => {
    expect(toPlaceMatch(ZIP_NASHVILLE)).toEqual({
      label: '37203, Nashville, Davidson County, Middle Tennessee, Tennessee', countryName: 'United States',
      name: 'Nashville, Tennessee', geo: 'geo:36.16,-86.79', country: 'US', postcode: true,
    });
    expect(toPlaceMatch(ZIP_UKRAINE)?.name).toBe('Lokhvytsia, Poltava Oblast');
    expect(toPlaceMatch(ZIP_SEOUL)?.name).toBe('Seoul');
  });

  it('drops what is not an area: a house, a street, an office', () => {
    expect(toPlaceMatch(HOUSE)).toBeNull();
    expect(toPlaceMatch(OFFICE)).toBeNull();
    expect(toPlaceMatch({ ...ESSEX, addresstype: 'road' })).toBeNull();
    expect(toPlaceMatch({ ...ESSEX, lat: 'x' })).toBeNull();
  });

  it('keeps areas only, once each, at most six', () => {
    const many = [HOUSE, ESSEX, ESSEX, ZIP_NASHVILLE, ZIP_UKRAINE, ZIP_SEOUL, TENNESSEE, { ...TENNESSEE, osm_id: 1 }, { ...TENNESSEE, osm_id: 2 }, 'junk', null];
    const matches = toPlaceMatches(many);
    expect(matches).toHaveLength(6);
    expect(matches[0].osm).toBe('R62162');
    expect(toPlaceMatches({ error: 'x' })).toEqual([]);
  });

  it('builds the upstream URL and reads the language', () => {
    const url = new URL(placeSearchUrl(DEFAULT_PLACE_SEARCH_URL, 'Essex, UK', 'en-gb'));
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'Essex, UK', format: 'jsonv2', addressdetails: '1', limit: '10', 'accept-language': 'en-gb' });
    expect(placeSearchLanguage('de')).toBe('de');
    expect(placeSearchLanguage('en; drop')).toBe('en');
    expect(placeSearchLanguage(undefined)).toBe('en');
  });
});

describe('/api/place-search', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    __resetPlaceSearchForTests();
    __resetRateLimiterForTests();
    delete process.env.PLACE_SEARCH_URL;
  });
  afterEach(() => vi.useRealTimers());

  it('asks Nominatim once with MSP\'s User-Agent and nothing of the caller', async () => {
    mockFetch.mockImplementation(async () => answer([ESSEX, HOUSE]));
    const { status, body, res } = await ask({ q: '  Essex,   UK ', lang: 'en' }, { cookie: 'secret=1', 'user-agent': 'Browser/1' });
    expect(status).toBe(200);
    expect(body.matches).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(new URL(url).searchParams.get('q')).toBe('Essex, UK');
    expect(init.headers).toEqual({ Accept: 'application/json', 'User-Agent': USER_AGENT });
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, max-age=3600');
  });

  it('answers a repeat from its cache, whatever the case and spacing', async () => {
    mockFetch.mockImplementation(async () => answer([ZIP_NASHVILLE, ZIP_UKRAINE]));
    await ask({ q: '37203' });
    const again = await ask({ q: ' 37203 ' });
    expect(again.status).toBe(200);
    expect(again.body.matches.map((m: { name: string }) => m.name)).toEqual(['Nashville, Tennessee', 'Lokhvytsia, Poltava Oblast']);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('refuses a street address and sends nothing', async () => {
    const { status, body } = await ask({ q: '123 Main St, Austin' });
    expect(status).toBe(400);
    expect(body.error).toMatch(/not a street address/);
    expect((await ask({ q: '' })).status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('spaces its calls to Nominatim at least a second apart', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    mockFetch.mockImplementation(async () => { times.push(Date.now()); return answer([ESSEX]); });
    const first = ask({ q: 'Essex' });
    const second = ask({ q: 'Tennessee' });
    await vi.advanceTimersByTimeAsync(1500);
    await Promise.all([first, second]);
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1100);
  });

  it('turns a press away rather than queue it for long', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(async () => answer([ESSEX]));
    const pending = ['a1', 'b1', 'c1', 'd1', 'e1'].map(q => ask({ q: q.replace(/\d/, '') + 'x' }));
    const sixth = await ask({ q: 'sixth' });
    expect(sixth.status).toBe(503);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(pending);
  });

  it('limits one caller', async () => {
    mockFetch.mockImplementation(async () => answer([]));
    vi.useFakeTimers();
    let last = 0;
    for (let i = 0; i < 31; i++) {
      const pending = ask({ q: `place ${'x'.repeat(i + 1)}` });
      await vi.advanceTimersByTimeAsync(1200);
      last = (await pending).status;
    }
    expect(last).toBe(429);
  });

  it('reports a failed search without its details', async () => {
    mockFetch.mockImplementation(async () => answer('blocked', 403));
    expect((await ask({ q: 'Essex' })).status).toBe(502);
    mockFetch.mockRejectedValue(new Error('timeout'));
    expect((await ask({ q: 'Tennessee' })).status).toBe(502);
  });

  it('refuses an answer too large to be Nominatim\'s', async () => {
    mockFetch.mockImplementation(async () => answer('[' + '{},'.repeat(100_000) + '{}]'));
    expect((await ask({ q: 'Essex' })).status).toBe(502);
  });

  it('switches the service with PLACE_SEARCH_URL', async () => {
    process.env.PLACE_SEARCH_URL = 'https://geo.example/search';
    mockFetch.mockImplementation(async () => answer([ESSEX]));
    await ask({ q: 'Essex' });
    expect(String(mockFetch.mock.calls[0][0]).startsWith('https://geo.example/search?')).toBe(true);
  });

  it('allows only GET', async () => {
    const { req, res } = createMockReqRes({ q: 'Essex' }, {}, 'POST');
    await handler(req, res as never);
    expect(res.status).toHaveBeenCalledWith(405);
  });
});
