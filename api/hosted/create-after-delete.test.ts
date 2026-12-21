import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// The Blob store as the endpoint sees it: list() knows every write and delete at once,
// but a file is read through a CDN that can serve the earlier copy of a path, a deleted
// one too, for a minute (vercel.com/docs/vercel-blob).
const CDN_MS = 60_000;
const files = new Map<string, { body: string; uploadedAt: Date }>();
const cdn = new Map<string, { body: string; until: number }>();
const pathOf = (url: string) => url.replace('https://blob.test/', '');
const changed = (path: string) => {
  const copy = cdn.get(path);
  if (copy) copy.until = Math.min(copy.until, Date.now() + CDN_MS);
};
vi.mock('@vercel/blob', () => ({
  list: vi.fn(async ({ prefix = '' }: { prefix?: string }) => ({
    blobs: [...files].filter(([path]) => path.startsWith(prefix))
      .map(([pathname, { uploadedAt }]) => ({ pathname, url: `https://blob.test/${pathname}`, uploadedAt })),
    hasMore: false
  })),
  put: vi.fn(async (path: string, body: string) => {
    files.set(path, { body, uploadedAt: new Date() });
    changed(path);
    return { url: `https://blob.test/${path}` };
  }),
  del: vi.fn(async (urls: string | string[]) => {
    for (const path of [urls].flat().map(pathOf)) { files.delete(path); changed(path); }
  })
}));
vi.mock('../_utils/feedUtils.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_utils/feedUtils.js')>()),
  notifyPodcastIndex: vi.fn(async () => ({}))
}));

import createHandler from './index';
import feedHandler from './[feedId]';

const FEED = '11111111-2222-4333-8444-555555555555';
const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const xml = (title: string) => `<?xml version="1.0"?><rss><channel><title>${title}</title></channel></rss>`;

type Handler = (req: VercelRequest, res: VercelResponse) => unknown;
const call = async (handler: Handler, request: Partial<VercelRequest>) => {
  const out: { status?: number; body?: Record<string, unknown>; headers: Record<string, string> } = { headers: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    send() { return res; }, end() { return res; },
    setHeader(name: string, value: string) { out.headers[name] = value; return res; }
  };
  await handler({ headers: {}, query: {}, ...request } as VercelRequest, res as unknown as VercelResponse);
  return out;
};
const create = (editToken: string) =>
  call(createHandler, { method: 'POST', body: { xml: xml('New'), title: 'New', podcastGuid: FEED, editToken } });
const save = (editToken: string) =>
  call(feedHandler, { method: 'PUT', query: { feedId: FEED }, headers: { 'x-edit-token': editToken }, body: { xml: xml('Saved'), title: 'Saved' } });
const remove = (editToken: string) =>
  call(feedHandler, { method: 'DELETE', query: { feedId: FEED }, headers: { 'x-edit-token': editToken } });
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  files.clear();
  cdn.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = pathOf(url);
    const copy = cdn.get(path);
    const body = copy && copy.until > Date.now() ? copy.body : files.get(path)?.body;
    if (body === undefined) return new Response('', { status: 404 });
    if (!copy || copy.until <= Date.now()) cdn.set(path, { body, until: Infinity });
    return new Response(body);
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('a new feed with the GUID of a deleted one', () => {
  beforeEach(async () => {
    expect((await create(FIRST)).status).toBe(201);
    wait(1000);
    expect((await save(FIRST)).status).toBe(200);
    wait(1000);
    expect((await remove(FIRST)).status).toBe(200);
  });

  it('has to wait until the deleted record can no longer be read', async () => {
    wait(5000);
    const answer = await create(SECOND);
    expect(answer.status).toBe(503);
    expect(answer.body?.error).toMatch(/deleted a moment ago/);
    expect(Number(answer.headers['Retry-After'])).toBeGreaterThan(0);
    expect(files.has(`feeds/${FEED}.xml`)).toBe(false);
    expect(files.has(`feeds/${FEED}.meta.json`)).toBe(false);
  });

  it('can then be created, and belongs to its own token only', async () => {
    let answer = await create(SECOND);
    for (let i = 0; i < 10 && answer.status !== 201; i++) {
      wait(Number(answer.headers['Retry-After']) * 1000);
      answer = await create(SECOND);
    }
    expect(answer.status).toBe(201);
    expect((await save(FIRST)).status).toBe(403);
    expect((await remove(FIRST)).status).toBe(403);
    expect((await save(SECOND)).status).toBe(200);
  });
});

it('a GUID with no earlier feed needs no wait', async () => {
  expect((await create(FIRST)).status).toBe(201);
});
