import { describe, expect, it } from 'vitest';
import { checkAddress, checkAddresses } from './addressCheck';
import type { AddressNetwork } from './addressCheck';

const FEED = '<rss><channel><podcast:guid>ABC</podcast:guid><lastBuildDate>Thu, 17 Dec 2026 12:00:00 GMT</lastBuildDate></channel></rss>';

function net(overrides: Partial<AddressNetwork> = {}): AddressNetwork {
  return {
    readFeed: async () => ({ text: FEED }),
    head: async () => ({ status: 200, size: 100 }),
    loads: async () => true,
    ...overrides,
  };
}

describe('checkAddress: the feed', () => {
  it('is ok with the same guid and date', async () => {
    const r = await checkAddress({ url: 'u', role: 'feed', podcastGuid: 'abc', lastBuildDate: '2026-12-17T12:00:00Z' }, net());
    expect(r.status).toBe('ok');
  });
  it('finds another feed, an old copy and a missing file', async () => {
    expect((await checkAddress({ url: 'u', role: 'feed', podcastGuid: 'xyz' }, net())).status).toBe('different');
    expect((await checkAddress({ url: 'u', role: 'feed', podcastGuid: 'abc', lastBuildDate: '2026-12-18T00:00:00Z' }, net())).status).toBe('different');
    expect((await checkAddress({ url: 'u', role: 'feed' }, net({ readFeed: async () => ({ error: '404', missing: true }) }))).status).toBe('missing');
    expect((await checkAddress({ url: 'u', role: 'feed' }, net({ readFeed: async () => ({ error: 'no answer', missing: false }) }))).status).toBe('unreadable');
  });
});

describe('checkAddress: a song or the cover', () => {
  it('compares the size', async () => {
    expect((await checkAddress({ url: 'u', role: 'audio', size: 100 }, net())).status).toBe('ok');
    expect((await checkAddress({ url: 'u', role: 'audio', size: 99 }, net())).status).toBe('different');
    expect((await checkAddress({ url: 'u', role: 'audio', size: 99 }, net({ head: async () => ({ status: 200, size: null }) }))).status).toBe('ok');
  });
  it('reports a missing file and a refusal', async () => {
    expect((await checkAddress({ url: 'u', role: 'image' }, net({ head: async () => ({ status: 404, size: null }) }))).status).toBe('missing');
    expect((await checkAddress({ url: 'u', role: 'image' }, net({ head: async () => ({ status: 403, size: null }) }))).status).toBe('unreadable');
  });
  it('falls back to a load when the host sends no CORS headers', async () => {
    expect((await checkAddress({ url: 'u', role: 'audio' }, net({ head: async () => null }))).status).toBe('loads');
    expect((await checkAddress({ url: 'u', role: 'audio' }, net({ head: async () => null, loads: async () => false }))).status).toBe('missing');
  });
});

it('checkAddresses keeps the order of the targets', async () => {
  const results = await checkAddresses(
    [{ url: 'a', role: 'audio' }, { url: 'b', role: 'image' }, { url: 'c', role: 'audio' }],
    net({ head: async url => (url === 'b' ? { status: 404, size: null } : { status: 200, size: 1 }) }),
    undefined,
    2
  );
  expect(results.map(r => `${r.url}:${r.status}`)).toEqual(['a:ok', 'b:missing', 'c:ok']);
});
