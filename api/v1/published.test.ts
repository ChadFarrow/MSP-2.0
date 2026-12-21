import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { buildFeeds, readBuildFeedRequest } from '../../src/utils/buildFeed';
import { BUILD_FEED_EXAMPLE } from '../../src/utils/buildFeedRequest';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);
// A file with HANG in it stands for one that holds the parser in a way that nobody found yet.
vi.mock('fast-xml-parser', async importOriginal => {
  const original = await importOriginal<typeof import('fast-xml-parser')>();
  const validate = (xml: string) => {
    while (xml.includes('HANG'));
    return original.XMLValidator.validate(xml);
  };
  return { ...original, XMLValidator: { validate } };
});
vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34', family: 4 }] }));

interface Result { feedUrl: string; result: string; title?: string; guid?: string; builtAt?: string | null; medium?: string; podcastIndexId?: number | null; code?: string; message?: string }

async function call(body: unknown, ip = '203.0.113.9') {
  const { default: handler } = await import('./published');
  const answer = { status: 0, body: {} as { results?: Result[]; errors?: { field: string; code: string }[] }, headers: new Map<string, string>() };
  const res = {
    status: (status: number) => { answer.status = status; return res; },
    json: (json: never) => { answer.body = json; return res; },
    setHeader: (name: string, value: unknown) => { answer.headers.set(name, String(value)); return res; }
  };
  await handler({ method: 'POST', body, query: {}, headers: { 'x-forwarded-for': ip } } as unknown as VercelRequest, res as unknown as VercelResponse);
  return answer;
}

const ALBUM = 'https://band.example.com/album.xml';
const ARTIST = 'https://band.example.com/artist.xml';
const PODPING = 'https://podping.example.com/';
const INDEX = 'https://api.podcastindex.org/api/1.0/';
const built = buildFeeds(readBuildFeedRequest(BUILD_FEED_EXAMPLE));
if (!built.ok) throw new Error('the example is wrong');
const albumXml = built.feeds.albumFeed.xml;
const artistXml = built.feeds.artistFeed!.xml;
/** What MSP finds in the two files. */
const builtAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
const LOW_TIDE = { title: 'Low Tide', guid: built.feeds.albumFeed.guid, builtAt, medium: 'music' };
const LANTERNS = { title: 'The Paper Lanterns', guid: built.feeds.artistFeed!.guid, builtAt, medium: 'publisher' };

/** `online`: the files on the artist's host. Podcast Index and the podping server are fakes. */
function serve(online: Record<string, string | (() => Response)>, add: () => Response = () => Response.json({ status: 'true', feed: { id: 4242 } })) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.startsWith(`${INDEX}hub/pubnotify`)) return new Response('');
    if (url.startsWith(`${INDEX}add/byfeedurl`)) return add();
    if (url.startsWith(PODPING)) return new Response('ok');
    const file = online[url];
    if (typeof file === 'function') return file();
    return file === undefined ? new Response('no', { status: 404 }) : new Response(file);
  });
}
/** What went out: the host and the feed, without the reads of the feed itself. */
const sent = () => mockFetch.mock.calls.map(([url]) => new URL(url)).filter(url => url.hostname !== 'band.example.com').map(url => `${url.pathname.split('/').pop() || 'podping'} ${url.searchParams.get('url')} ${url.searchParams.get('medium') ?? ''}`.trim());

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('PODCASTINDEX_API_KEY', 'test-key');
  vi.stubEnv('PODCASTINDEX_API_SECRET', 'test-secret');
  vi.stubEnv('PODPING_ENDPOINT_URL', PODPING);
  vi.stubEnv('PODPING_BEARER_TOKEN', 'test-token');
  mockFetch.mockReset();
  serve({ [ALBUM]: albumXml, [ARTIST]: artistXml });
});

describe('POST /api/v1/published', () => {
  // The medium is the hot spot: without it the podping is of a kind that music apps ignore.
  it('adds each feed to Podcast Index and sends a podping with its medium', async () => {
    const { status, body, headers } = await call({ feedUrls: [ALBUM, ARTIST] });
    expect(status).toBe(200);
    expect(headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(body).toEqual({
      version: 'v1',
      results: [
        { feedUrl: ALBUM, result: 'sent', ...LOW_TIDE, podcastIndexId: 4242 },
        { feedUrl: ARTIST, result: 'sent', ...LANTERNS, podcastIndexId: 4242 }
      ]
    });
    expect(sent().sort()).toEqual([
      `byfeedurl ${ALBUM}`, `byfeedurl ${ARTIST}`, `podping ${ALBUM} music`, `podping ${ARTIST} publisher`, `pubnotify ${ALBUM}`, `pubnotify ${ARTIST}`
    ]);
  });

  it('knows a video feed', async () => {
    serve({ [ALBUM]: albumXml.replace('<podcast:medium>music<', '<podcast:medium>video<') });
    expect((await call({ feedUrls: [ALBUM] })).body.results).toEqual([{ feedUrl: ALBUM, result: 'sent', ...LOW_TIDE, medium: 'video', podcastIndexId: 4242 }]);
  });

  it('says what it found and sends nothing with checkOnly, and sends after it', async () => {
    const { body } = await call({ feedUrls: [ALBUM, ARTIST, 'https://band.example.com/gone.xml'], checkOnly: true });
    expect(body.results).toEqual([
      { feedUrl: ALBUM, result: 'ready', ...LOW_TIDE },
      { feedUrl: ARTIST, result: 'ready', ...LANTERNS },
      expect.objectContaining({ result: 'refused', code: 'not_online' })
    ]);
    expect(sent()).toEqual([]);
    expect((await call({ feedUrls: [ALBUM], checkOnly: false })).body.results![0].result).toBe('sent');
  });

  // Text and not markup, cut at a length: the file can be anyone's.
  it.each([
    ['Salt &amp; &lt;b&gt;&quot;Sand&quot;&lt;/b&gt; &apos;n&apos; &amp;lt;', `Salt & <b>"Sand"</b> 'n' &lt;`],
    ['x'.repeat(5000), 'x'.repeat(300)]
  ])('gives the title %.20s as text', async (inXml, title) => {
    serve({ [ALBUM]: albumXml.replace('<title>Low Tide<', `<title>${inXml}<`) });
    expect((await call({ feedUrls: [ALBUM], checkOnly: true })).body.results![0].title).toBe(title);
  });

  it('gives no time for a feed with a wrong or no build date', async () => {
    for (const date of ['<lastBuildDate>soon</lastBuildDate>', '']) {
      serve({ [ALBUM]: albumXml.replace(/<lastBuildDate>.*?<\/lastBuildDate>/, date) });
      expect((await call({ feedUrls: [ALBUM], checkOnly: true })).body.results).toEqual([{ feedUrl: ALBUM, result: 'ready', ...LOW_TIDE, builtAt: null }]);
    }
  });

  it('sends nothing twice for one feed: in one call, in two at once, and in the next', async () => {
    await Promise.all([call({ feedUrls: [ALBUM, ALBUM, `${ALBUM} `, `${ALBUM}#x`] }), call({ feedUrls: [ALBUM] }, '203.0.113.10')]);
    const { body } = await call({ feedUrls: [ALBUM] });
    expect(body.results).toEqual([expect.objectContaining({ feedUrl: ALBUM, result: 'already_sent' })]);
    expect(sent().filter(line => line.startsWith('podping'))).toHaveLength(1);
    expect(sent().filter(line => line.startsWith('byfeedurl'))).toHaveLength(1);
  });

  it('sends again after five minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    try {
      await call({ feedUrls: [ALBUM] });
      vi.setSystemTime(1_800_000_000_000 + 5 * 60_000 - 1);
      expect((await call({ feedUrls: [ALBUM] })).body.results![0].result).toBe('already_sent');
      vi.setSystemTime(1_800_000_000_000 + 5 * 60_000);
      expect((await call({ feedUrls: [ALBUM] })).body.results![0].result).toBe('sent');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<[string, string | (() => Response) | undefined, string]>([
    ['a feed of another tool', albumXml.replace(/<generator>.*?<\/generator>/, '<generator>Some Podcast Tool</generator>'), 'not_made_by_msp'],
    ['a feed with no generator', albumXml.replace(/<generator>.*?<\/generator>/, ''), 'not_made_by_msp'],
    ['a feed of another medium', albumXml.replace('<podcast:medium>music<', '<podcast:medium>podcast<'), 'not_a_feed'],
    ['a medium that stands only in a comment', albumXml.replace('<podcast:medium>music</podcast:medium>', '').replace('<channel>', '<!-- <podcast:medium>video</podcast:medium> --><channel>'), 'not_a_feed'],
    ['a feed with a DOCTYPE', albumXml.replace('<rss', '<!DOCTYPE rss [<!ENTITY a "b">]><rss'), 'not_a_feed'],
    ['a feed with a DOCTYPE behind a comment', albumXml.replace('<rss', '<!-- <rss --><!DOCTYPE rss [<!ENTITY a "b">]><rss'), 'not_a_feed'],
    ['a cut file', albumXml.slice(0, -40), 'not_a_feed'],
    ['a web page', '<!doctype html><html><p>MSP 2.0</html>', 'not_a_feed'],
    ['a file that is not there', undefined, 'not_online'],
    ['a host that blocks', () => new Response('', { status: 403 }), 'not_online'],
    ['a very large file', `${albumXml}${' '.repeat(1024 * 1024)}`, 'too_large']
  ])('sends nothing for %s', async (_name, file, code) => {
    serve(file === undefined ? {} : { [ALBUM]: file });
    const { status, body } = await call({ feedUrls: [ALBUM] });
    expect(status).toBe(200);
    expect(body.results).toEqual([{ feedUrl: ALBUM, result: 'refused', code, message: expect.any(String) }]);
    expect(sent()).toEqual([]);
  });

  // Each of these held a parser for more than 20 s: the first two the editor's, the third any
  // fast-xml-parser that has jPath on. READ_XML_MS would stop them, but as `too_slow`.
  const fill = (length: number, part: (i: number) => string) => {
    const parts: string[] = [];
    for (let i = 0, size = 0; size < length; i++) size += parts[parts.push(part(i)) - 1].length;
    return parts.join('');
  };
  it.each([
    ['28,000 publishers', `<podcast:publisher>${fill(1_000_000, i => `<podcast:remoteItem feedGuid="${i.toString(36)}"/>`)}</podcast:publisher>`],
    ['a tag with 70,000 attributes', `<a ${fill(500_000, i => `b${i.toString(36)}="" `)}>${fill(500_000, () => 'x<c/>')}</a>`],
    ['a tag name of 250,000 letters', `<${'a'.repeat(250_000)}\u0100>${fill(500_000, () => '<a/>x')}</${'a'.repeat(250_000)}\u0100>`]
  ])('reads a hostile file with %s in a short time', async (_name, part) => {
    serve({ [ALBUM]: albumXml.replace('</channel>', `${part}</channel>`) });
    const start = performance.now();
    const { body } = await call({ feedUrls: [ALBUM] });
    expect(performance.now() - start).toBeLessThan(4000);
    expect(body.results![0].result).toBe('sent');
  });

  it('stops a file that holds the parser, and reads no more files of that call', async () => {
    const other = 'https://band.example.com/other.xml';
    serve({ [ALBUM]: albumXml.replace('</channel>', '<a>HANG</a></channel>'), [other]: albumXml });
    const start = performance.now();
    const { body } = await call({ feedUrls: [ALBUM, other] });
    expect(performance.now() - start).toBeLessThan(4000);
    expect(body.results!.map(({ code }) => code)).toEqual(['too_slow', 'too_slow']);
    expect(sent()).toEqual([]);
    expect((await call({ feedUrls: [other] })).body.results![0].result).toBe('sent');
  });

  it('has the guard of the site against a host that blocks the second request', async () => {
    let reads = 0;
    serve({ [ALBUM]: () => (reads++ === 0 ? new Response(albumXml) : new Response('', { status: 403 })) });
    expect((await call({ feedUrls: [ALBUM] })).body.results![0]).toMatchObject({ result: 'refused', code: 'blocked_by_host', title: 'Low Tide' });
    expect(sent()).toEqual([]);
  });

  it('sends nothing for a file that goes away between the two requests', async () => {
    let reads = 0;
    serve({ [ALBUM]: () => (reads++ === 0 ? new Response(albumXml) : new Response('', { status: 404 })) });
    expect((await call({ feedUrls: [ALBUM] })).body.results![0]).toMatchObject({ result: 'refused', code: 'not_online' });
    expect(sent()).toEqual([]);
  });

  it.each(["https://band.example.com/it's.xml", 'band.example.com/album.xml', 'http://127.0.0.1/album.xml', 'https://band.example.com:8080/album.xml'])('refuses the address %s', async feedUrl => {
    serve({ [feedUrl]: albumXml });
    expect((await call({ feedUrls: [feedUrl] })).body.results![0].result).toBe('refused');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('does not ask Podcast Index to list a feed that is hidden', async () => {
    serve({ [ALBUM]: albumXml.replace('</channel>', '<itunes:block>Yes</itunes:block></channel>') });
    expect((await call({ feedUrls: [ALBUM] })).body.results).toEqual([{ feedUrl: ALBUM, result: 'sent', ...LOW_TIDE, podcastIndexId: null }]);
    expect(sent()).toEqual([`pubnotify ${ALBUM}`, `podping ${ALBUM} music`]);
  });

  it('says so when Podcast Index does not confirm the feed', async () => {
    serve({ [ALBUM]: albumXml }, () => Response.json({ status: 'false', description: 'secret detail' }, { status: 400 }));
    const [result] = (await call({ feedUrls: [ALBUM] })).body.results!;
    expect(result).toMatchObject({ result: 'sent', podcastIndexId: null, code: 'not_added' });
    expect(JSON.stringify(result)).not.toContain('secret detail');
  });

  it.each<[string, unknown, string[]]>([
    ['no list', {}, ['feedUrls missing']],
    ['an empty list', { feedUrls: [] }, ['feedUrls missing']],
    ['11 feeds', { feedUrls: Array.from({ length: 11 }, (_, i) => `https://band.example.com/${i}.xml`) }, ['feedUrls too_many']],
    ['something else in the list', { feedUrls: [ALBUM, 7, ''] }, ['feedUrls[1] wrong_type', 'feedUrls[2] missing']]
  ])('answers 422 to %s', async (_name, body, expected) => {
    const answer = await call(body);
    expect(answer.status).toBe(422);
    expect(answer.body.errors!.map(({ field, code }) => `${field} ${code}`)).toEqual(expected);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('takes 60 feeds in an hour from one address', async () => {
    const ten = (n: number) => ({ feedUrls: Array.from({ length: 10 }, (_, i) => `https://band.example.com/${n}-${i}.xml`) });
    for (let n = 0; n < 6; n++) expect((await call(ten(n))).status).toBe(200);
    const { status, headers } = await call({ feedUrls: [ALBUM] });
    expect(status).toBe(429);
    expect(headers.get('Retry-After')).toBeTruthy();
    expect((await call({ feedUrls: [ALBUM] }, '203.0.113.10')).status).toBe(200);
  });
});
