import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { BUILD_FEED_EXAMPLE } from '../../src/utils/buildFeedRequest';
import { cbrFrames, id3Tag, png, xingFrame } from '../_utils/testFiles';
import { USER_AGENT } from '../_utils/userAgent';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);
const mockLookup = vi.fn();
vi.mock('node:dns/promises', () => ({ lookup: (...args: unknown[]) => mockLookup(...args) }));

type Answer = { status: number; body: { [key: string]: never } & { errors?: Issue[]; warnings?: Issue[] }; headers: Map<string, string> };
type Issue = { field: string; code: string; message: string };

async function call(method: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const { default: handler } = await import('./build-feed');
  const answer: Answer = { status: 0, body: {}, headers: new Map() };
  const res = {
    status: (status: number) => { answer.status = status; return res; },
    json: (json: never) => { answer.body = json; return res; },
    end: () => res,
    setHeader: (name: string, value: unknown) => { answer.headers.set(name, String(value)); return res; }
  };
  await handler({ method, body, query: {}, headers } as unknown as VercelRequest, res as unknown as VercelResponse);
  return answer;
}
const list = (issues: Issue[] | undefined) => (issues ?? []).map(({ field, code }) => `${field} ${code}`);

type Request = typeof BUILD_FEED_EXAMPLE;
const request = (change: (request: Request) => unknown = () => {}) => {
  const copy = structuredClone(BUILD_FEED_EXAMPLE);
  change(copy);
  return copy;
};
const noFacts = (r: Request) => r.tracks.forEach(track => Object.assign(track, { lengthBytes: undefined, durationSeconds: undefined }));

/** A host that has `file` and answers ranges, as a real one does. */
const file = (bytes: Uint8Array, type: string, size = bytes.length) => (init: RequestInit) => {
  const [from, to] = /bytes=(\d+)-(\d+)/.exec(new Headers(init.headers).get('range') ?? '')!.slice(1).map(Number);
  const part = new Uint8Array(to - from + 1);
  part.set(bytes.subarray(from, to + 1));
  return new Response(part.subarray(0, Math.max(0, size - from)), { status: 206, headers: { 'content-type': type, 'content-range': `bytes ${from}-${Math.min(to, size - 1)}/${size}` } });
};
const lightning = () => Response.json({ tag: 'payRequest' });
type Host = Record<string, (init: RequestInit) => Response | Promise<Response>>;
const HOST: Host = {
  [BUILD_FEED_EXAMPLE.album.coverUrl]: file(png(3000, 3000), 'image/png'),
  [BUILD_FEED_EXAMPLE.artist.photoUrl]: file(png(1400, 1400), 'image/png'),
  [BUILD_FEED_EXAMPLE.album.extraImages[0].url]: file(png(3000, 1000), 'image/png'),
  [BUILD_FEED_EXAMPLE.tracks[1].artUrl!]: file(png(1500, 1500), 'image/png'),
  'https://example.com/.well-known/lnurlp/june': lightning,
  'https://example.com/.well-known/lnurlp/lanterns': lightning,
  'https://example.com/.well-known/lnurlp/sam': lightning
};
const [SONG_1, SONG_2] = BUILD_FEED_EXAMPLE.tracks.map(track => track.mp3Url);
/** Every fetch that no host answers is a 404. */
const serve = (host: Host = {}) => mockFetch.mockImplementation(async (url: string, init: RequestInit) =>
  ({ ...HOST, ...host })[url]?.(init) ?? new Response('<html>no</html>', { status: 404, headers: { 'content-type': 'text/html' } }));
const fetched = () => mockFetch.mock.calls.map(([url]) => String(url));

beforeEach(async () => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('PODCASTINDEX_API_KEY', '');
  vi.stubEnv('PODCASTINDEX_API_SECRET', '');
  mockFetch.mockReset();
  mockLookup.mockReset().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  serve();
});

describe('GET /api/v1/build-feed', () => {
  it('shows the schema that checks the request, and an example that passes', async () => {
    const { status, body } = await call('GET');
    expect(status).toBe(200);
    expect(body).toMatchObject({ version: 'v1', example: BUILD_FEED_EXAMPLE, schema: { $schema: expect.any(String), type: 'object', required: ['artist', 'album', 'tracks'] } });
    expect((await call('POST', body.example)).status).toBe(200);
  });
});

describe('POST /api/v1/build-feed', () => {
  it('builds both feeds with no warning, open to every origin, and keeps nothing', async () => {
    const { status, body, headers } = await call('POST', request());
    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(['version', 'albumFeed', 'artistFeed', 'tracks', 'warnings']);
    expect(body.warnings).toEqual([]);
    expect(headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(headers.has('Access-Control-Allow-Credentials')).toBe(false);
    expect(headers.get('Cache-Control')).toBe('no-store');
    // Everything it sends is a GET that names MSP.
    for (const [, init] of mockFetch.mock.calls) {
      expect(init.method ?? 'GET').toBe('GET');
      expect(new Headers(init.headers).get('user-agent')).toBe(USER_AGENT);
    }
  });

  it('answers 422 with every mistake, and looks up no warnings for it', async () => {
    const { status, body } = await call('POST', request(r => {
      Object.assign(r.album, { title: null, coverUrl: 'cover.jpg' });
      Object.assign(r.tracks[1], { title: '' });
    }));
    expect(status).toBe(422);
    expect(Object.keys(body)).toEqual(['version', 'errors']);
    expect(list(body.errors)).toEqual(['album.title missing', 'tracks[1].title missing', 'album.coverUrl url_scheme']);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['bad JSON as text', '{"artist":', {}],
    ['no body', undefined, {}],
    ['a form', { artist: 'x' }, { 'content-type': 'application/x-www-form-urlencoded' }]
  ])('answers 400 to %s, in the shape of a 422', async (_name, body, headers) => {
    const answer = await call('POST', body, headers);
    expect(answer.status).toBe(400);
    expect(list(answer.body.errors)).toEqual([' not_json']);
  });

  it('answers 400 when Vercel throws on bad JSON', async () => {
    const { default: handler } = await import('./build-feed');
    const status = vi.fn().mockReturnThis();
    const req = { method: 'POST', headers: {}, get body() { throw new Error('Invalid JSON'); } };
    await handler(req as unknown as VercelRequest, { status, json: vi.fn(), setHeader: vi.fn() } as unknown as VercelResponse);
    expect(status).toHaveBeenCalledWith(400);
  });

  it('takes the body as text or bytes too, and 256 kB at most', async () => {
    expect((await call('POST', JSON.stringify(request()))).status).toBe(200);
    expect((await call('POST', Buffer.from(JSON.stringify(request())))).status).toBe(200);
    expect((await call('POST', request(r => { r.album.description = 'x'.repeat(260_000); }))).status).toBe(413);
    expect((await call('POST', request(), { 'content-length': '300000' })).status).toBe(413);
  });

  it('answers 429 to call 61 in an hour from one address, with the time to wait', async () => {
    const ip = { 'x-forwarded-for': '203.0.113.9' };
    for (let i = 0; i < 60; i++) expect((await call('POST', {}, ip)).status).toBe(422);
    const { status, body, headers } = await call('POST', {}, ip);
    expect(status).toBe(429);
    expect(Number(headers.get('Retry-After'))).toBeGreaterThan(3500);
    expect(list(body.errors)).toEqual([' too_many_calls']);
    expect((await call('POST', {}, { 'x-forwarded-for': '203.0.113.10' })).status).toBe(422);
  });
});

describe('the audio files', () => {
  const audio = (bytes: Uint8Array, size: number) => file(bytes, 'audio/mpeg', size);
  const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
  const facts = (body: Answer['body']) => {
    const xml = (body.albumFeed as { xml: string }).xml;
    return [...xml.matchAll(/length="(\d+)"[\s\S]*?<itunes:duration>([\d:]+)</g)].map(match => [match[1], match[2]]);
  };

  it('reads the size and the length from the start of the file', async () => {
    serve({ [SONG_1]: audio(join(xingFrame(10_000), cbrFrames(200)), 5_000_000), [SONG_2]: audio(cbrFrames(200), 3_200_000) });
    const { status, body } = await call('POST', request(noFacts));
    expect(status).toBe(200);
    expect(facts(body)).toEqual([['5000000', '00:04:21'], ['3200000', '00:03:20']]);
    expect(fetched().filter(url => url === SONG_1)).toHaveLength(1);
  });

  it('reads again behind a tag with a large cover in it', async () => {
    const tag = id3Tag(400_000);
    serve({ [SONG_1]: audio(join(tag, cbrFrames(200)), tag.length + 3_200_000), [SONG_2]: audio(cbrFrames(200), 3_200_000) });
    expect(facts((await call('POST', request(noFacts))).body)[0]).toEqual([String(tag.length + 3_200_000), '00:03:20']);
  });

  it('reads them for a request with another mistake too, so one answer names everything', async () => {
    const { body } = await call('POST', request(r => { noFacts(r); r.album.title = ''; r.tracks = [r.tracks[0]]; }));
    expect(list(body.errors)).toEqual(['album.title missing', 'tracks[0].durationSeconds duration_not_read', 'tracks[0].lengthBytes size_not_read']);
    expect(fetched()).toEqual([SONG_1]);
  });

  it('says what to send when it cannot read them', async () => {
    const page = () => new Response('<html>Log in</html>', { headers: { 'content-type': 'text/html', 'content-length': '5000' } });
    // The second host ignores the range: the size is known, but the audio is behind a tag.
    const wholeFile = () => new Response(id3Tag(400_000), { headers: { 'content-type': 'audio/mpeg', 'content-length': '3200000' } });
    serve({ [SONG_1]: page, [SONG_2]: wholeFile });
    const { status, body } = await call('POST', request(noFacts));
    expect(status).toBe(422);
    expect(list(body.errors)).toEqual(['tracks[0].durationSeconds duration_not_read', 'tracks[0].lengthBytes size_not_read', 'tracks[1].durationSeconds duration_not_read']);
  });
});

describe('the warnings from other hosts', () => {
  it('sees a wrong or missing picture and a Lightning address with no answer', async () => {
    serve({
      [BUILD_FEED_EXAMPLE.album.coverUrl]: file(png(600, 600), 'image/png'),
      [BUILD_FEED_EXAMPLE.artist.photoUrl]: () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
      'https://example.com/.well-known/lnurlp/sam': () => Response.json({ status: 'ERROR', reason: 'no such user' })
    });
    const { status, body } = await call('POST', request());
    expect(status).toBe(200);
    expect(list(body.warnings)).toEqual(['album.coverUrl artwork_size', 'artist.photoUrl link_broken', 'splits[0].lightningAddress lightning_address_no_answer']);
  });

  it('looks at the picture and the splits of a song too, and asks for one address once', async () => {
    const june = 'https://example.com/.well-known/lnurlp/june';
    const gone = () => new Response('no', { status: 404 });
    serve({ [june]: gone, [BUILD_FEED_EXAMPLE.tracks[1].artUrl!]: gone });
    const { body } = await call('POST', request(r => { r.tracks = [{ ...r.tracks[1], title: 'First' }, r.tracks[1]]; }));
    expect(list(body.warnings)).toEqual(['tracks[1].mp3Url same_file', 'tracks[0].artUrl link_broken', 'tracks[0].splits[0].lightningAddress lightning_address_no_answer']);
    expect(body.warnings![1].message).toMatch(/^Song 1: Song art: MSP could not load the picture/);
    expect(fetched().filter(url => url === june)).toHaveLength(1);
  });

  it('says that it did not check everything when the limit ends the checks, and calls no file broken for it', async () => {
    mockFetch.mockImplementation(async (url: string, init: RequestInit) => (url.includes('/.well-known/') ? lightning() : (HOST[url] ?? file(png(1500, 1500), 'image/png'))(init)));
    const { status, body } = await call('POST', request(r => {
      r.tracks = Array.from({ length: 60 }, (_, i) => ({
        ...r.tracks[0], mp3Url: `https://example.com/${i}.mp3`, artUrl: `https://h${i % 40}.example/${i}.png`,
        splits: [1, 2, 3].map(n => ({ name: 'x', lightningAddress: `p${i}-${n}@h${i % 40}.example`, split: 5 }))
      }));
    }));
    expect(status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(150);
    expect(list(body.warnings)).toEqual([' not_all_checked']);
  });

  const GUID = '11111111-1111-4111-8111-111111111111';
  const indexed = (url: string | undefined) => {
    vi.stubEnv('PODCASTINDEX_API_KEY', 'test-key');
    vi.stubEnv('PODCASTINDEX_API_SECRET', 'test-secret');
    serve({ [`https://api.podcastindex.org/api/1.0/podcasts/byguid?guid=${GUID}`]: () => Response.json(url ? { feed: { id: 1, url } } : { feed: [] }) });
    return call('POST', request(r => Object.assign(r.album, { guid: GUID })));
  };

  it('sees a GUID that Podcast Index has at another address', async () => {
    const { body } = await indexed('https://other.example.com/feed.xml');
    expect(list(body.warnings)).toEqual(['album.guid guid_in_use']);
    expect(body.warnings![0].message).toContain('https://other.example.com/feed.xml');
  });

  it('is silent when the GUID is at the same address, or not there, or there is no key', async () => {
    expect((await indexed(BUILD_FEED_EXAMPLE.album.feedUrl.replace('https', 'http'))).body.warnings).toEqual([]);
    expect((await indexed(undefined)).body.warnings).toEqual([]);
    vi.unstubAllEnvs();
    expect((await call('POST', request(r => Object.assign(r.album, { guid: GUID })))).body.warnings).toEqual([]);
  });
});

describe('abuse', () => {
  const song = (mp3Url: string) => request(r => { noFacts(r); r.tracks = [{ ...r.tracks[0], mp3Url }]; });

  it('sends nothing to a private address, another port or a private address behind a redirect', async () => {
    mockLookup.mockImplementation(async (host: string) => [{ address: host === 'inside.example' ? '10.0.0.7' : '93.184.216.34', family: 4 }]);
    serve({
      'https://redirect.example/a.mp3': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/' } }),
      'https://redirect.example/b.mp3': () => new Response(null, { status: 302, headers: { location: 'https://target.example:8443/' } })
    });
    const answers = [];
    for (const url of ['https://inside.example/a.mp3', 'http://127.0.0.1/a.mp3', 'https://target.example:22/a.mp3', 'https://redirect.example/a.mp3', 'https://redirect.example/b.mp3', 'https://gone.example/a.mp3']) {
      answers.push((await call('POST', song(url))).body);
    }
    expect(fetched()).toEqual(['https://redirect.example/a.mp3', 'https://redirect.example/b.mp3', 'https://gone.example/a.mp3']);
    // One answer for all, a file that is not there included: it says nothing about the target.
    expect(new Set(answers.map(body => JSON.stringify(body))).size).toBe(1);
  });

  it('sends 150 requests at most for one call, redirects included', async () => {
    let hop = 0;
    mockFetch.mockImplementation(async () => new Response(null, { status: 302, headers: { location: `https://h${hop % 40}.example/${hop++}` } }));
    const { status } = await call('POST', request(r => {
      noFacts(r);
      r.tracks = Array.from({ length: 60 }, (_, i) => ({ ...r.tracks[0], mp3Url: `https://h${i % 40}.example/${i}.mp3` }));
    }));
    expect(status).toBe(422);
    expect(mockFetch).toHaveBeenCalledTimes(150);
  });

  it('sends 600 requests at most to one host in an hour, for all callers', async () => {
    const songs = request(r => { noFacts(r); r.tracks = Array.from({ length: 60 }, (_, i) => ({ ...r.tracks[0], mp3Url: `https://target.example/${i}.mp3` })); });
    for (let i = 0; i < 12; i++) await call('POST', songs, { 'x-forwarded-for': `203.0.113.${i}` });
    expect(mockFetch).toHaveBeenCalledTimes(600);
  });

  it('asks 8 hosts at once at most, and reads a file that never ends no further than it must', async () => {
    let running = 0;
    let most = 0;
    let pulled = 0;
    mockFetch.mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise(resolve => setTimeout(resolve, 1));
      running--;
      return new Response(new ReadableStream({ pull: controller => { pulled++; controller.enqueue(new Uint8Array(16 * 1024)); } }), { headers: { 'content-type': 'audio/mpeg' } });
    });
    await call('POST', request(r => { noFacts(r); r.tracks = Array.from({ length: 40 }, (_, i) => ({ ...r.tracks[0], mp3Url: `https://target.example/${i}.mp3` })); }));
    expect(most).toBe(8);
    expect(mockFetch).toHaveBeenCalledTimes(40);
    expect(pulled / 40).toBeLessThanOrEqual(7);
  });
});
