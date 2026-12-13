import { describe, expect, it, vi } from 'vitest';
import { importS3Secret } from './s3Sign';
import {
  BucketError,
  checkConnection,
  checkPublicFeed,
  FEED_CACHE_CONTROL,
  FEED_CONTENT_TYPE,
  feedGuidOf,
  locate,
  MEDIA_CACHE_CONTROL,
  putObject,
  uploadMedia,
  writeFeed,
} from './bucketUpload';
import type { UploadContext } from './bucketUpload';

const SECRET = 'test-secret-not-real-0123456789abcdef';
const KEY_ID = 'test-key-id-0123456789';

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };

async function context(
  handler: (call: Call) => Response | Promise<Response>,
  targetChanges: Partial<UploadContext['target']> = {}
): Promise<{ ctx: UploadContext; calls: Call[] }> {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return {
    calls,
    ctx: {
      target: {
        provider: 'r2',
        endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
        bucket: 'my-bucket',
        region: 'auto',
        publicBaseUrl: 'https://music.example.com/',
        ...targetChanges,
      },
      credentials: { accessKeyId: KEY_ID, secretKey: await importS3Secret(SECRET) },
      fetchFn,
    },
  };
}


describe('putObject', () => {
  it('signs a PUT to the bucket path with the content headers and no secret anywhere', async () => {
    const { ctx, calls } = await context(() => new Response('', { status: 200, headers: { etag: '"abc"' } }));
    const result = await putObject(ctx, 'my-album/a.mp3', 'x', {
      contentType: 'audio/mpeg',
      cacheControl: MEDIA_CACHE_CONTROL,
      payloadHash: 'f'.repeat(64),
      ifNoneMatch: true,
    });
    expect(result).toEqual({ status: 'written', etag: '"abc"' });
    expect(calls[0].url).toBe('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/my-bucket/my-album/a.mp3');
    expect(calls[0].headers['if-none-match']).toBe('*');
    expect(calls[0].headers['cache-control']).toBe(MEDIA_CACHE_CONTROL);
    expect(calls[0].headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-key-id-0123456789\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;if-none-match;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(JSON.stringify(calls)).not.toContain(SECRET);
  });

  it('turns 412 into "exists" and 403 into an auth error that holds no body text', async () => {
    const { ctx } = await context(call =>
      call.headers['if-none-match']
        ? new Response('', { status: 412 })
        : new Response('<Error><Code>SignatureDoesNotMatch</Code><StringToSign>secret stuff</StringToSign></Error>', { status: 403 })
    );
    const opts = { contentType: 'text/plain', cacheControl: 'no-store', payloadHash: 'a'.repeat(64) };
    await expect(putObject(ctx, 'k', 'x', { ...opts, ifNoneMatch: true })).resolves.toEqual({ status: 'exists', etag: null });
    const error = await putObject(ctx, 'k', 'x', opts).catch(e => e);
    expect(error).toBeInstanceOf(BucketError);
    expect(error.kind).toBe('auth');
    expect(error.message).toContain('SignatureDoesNotMatch');
    expect(error.message).not.toContain('secret stuff');
  });

  it('reports a network error (often CORS) without the URL or headers', async () => {
    const { ctx } = await context(() => {
      throw new TypeError('Failed to fetch');
    });
    const error = await putObject(ctx, 'k', 'x', { contentType: 'text/plain', cacheControl: 'no-store', payloadHash: 'a'.repeat(64) }).catch(e => e);
    expect(error.kind).toBe('network');
    expect(error.message).toContain('CORS');
  });
});

describe('uploadMedia', () => {
  it('skips a file the public address already serves at the same size, and uploads the rest', async () => {
    const { ctx, calls } = await context(call => {
      if (call.method === 'HEAD' && call.url === 'https://music.example.com/my-album/old.11111111.mp3') {
        return new Response(null, { status: 200, headers: { 'content-length': '3' } });
      }
      if (call.method === 'HEAD') return new Response(null, { status: 404 });
      return new Response('', { status: 200, headers: { etag: '"e"' } });
    });
    const outcomes = await uploadMedia(ctx, [
      { key: 'my-album/old.11111111.mp3', file: new Blob(['abc']), sha256: '1'.repeat(64), contentType: 'audio/mpeg' },
      { key: 'my-album/new.22222222.mp3', file: new Blob(['abcd']), sha256: '2'.repeat(64), contentType: 'audio/mpeg' },
    ]);
    expect(outcomes).toEqual(['skipped', 'uploaded']);
    const puts = calls.filter(c => c.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toMatch(/new\.22222222\.mp3$/);
    expect(puts[0].headers['x-amz-content-sha256']).toBe('2'.repeat(64));
    // The public HEAD carries no signature.
    expect(calls.filter(c => c.method === 'HEAD').every(c => !('authorization' in c.headers))).toBe(true);
  });
});

describe('writeFeed', () => {
  const xml = '<rss><channel><podcast:guid>guid-1</podcast:guid></channel></rss>';

  it('writes a new feed with If-None-Match, the feed type and the short cache', async () => {
    const { ctx, calls } = await context(() => new Response('', { status: 200, headers: { etag: '"v1"' } }));
    const result = await writeFeed(ctx, 'my-album.xml', xml, 'guid-1', { lastEtag: null });
    expect(result).toMatchObject({ status: 'written', etag: '"v1"' });
    expect(calls[0].headers['if-none-match']).toBe('*');
    expect(calls[0].headers['content-type']).toBe(FEED_CONTENT_TYPE);
    expect(calls[0].headers['cache-control']).toBe(FEED_CACHE_CONTROL);
  });

  it('replaces its own last write with If-Match', async () => {
    const { ctx, calls } = await context(() => new Response('', { status: 200, headers: { etag: '"v2"' } }));
    await writeFeed(ctx, 'my-album.xml', xml, 'guid-1', { lastEtag: '"v1"' });
    expect(calls[0].headers['if-match']).toBe('"v1"');
    expect(calls[0].headers).not.toHaveProperty('if-none-match');
  });

  it('stops on a conflict and says whether the feed there is this one', async () => {
    const other = '<rss><channel><podcast:guid>guid-OTHER</podcast:guid></channel></rss>';
    const { ctx } = await context(call =>
      call.method === 'PUT'
        ? new Response('', { status: 412 })
        : new Response(other, { status: 200, headers: { etag: '"x"', 'last-modified': 'Wed, 09 Dec 2026 10:00:00 GMT' } })
    );
    const result = await writeFeed(ctx, 'my-album.xml', xml, 'guid-1', { lastEtag: null });
    expect(result).toEqual({ status: 'conflict', sameFeed: false, existingGuid: 'guid-OTHER', etag: '"x"', lastModified: 'Wed, 09 Dec 2026 10:00:00 GMT' });
  });

  it('tries once more when the feed vanished between the 412 and the read, and stops after that', async () => {
    const { ctx, calls } = await context(call => (call.method === 'PUT' ? new Response('', { status: 412 }) : new Response('', { status: 404 })));
    await expect(writeFeed(ctx, 'my-album.xml', xml, 'guid-1', { lastEtag: '"v1"' })).rejects.toThrow(/changed.*not found/);
    expect(calls.filter(c => c.method === 'PUT')).toHaveLength(2);
    expect(calls[2].headers['if-none-match']).toBe('*');
  });

  it('replaces after a yes with the ETag from the conflict', async () => {
    const { ctx, calls } = await context(() => new Response('', { status: 200, headers: { etag: '"v3"' } }));
    await writeFeed(ctx, 'my-album.xml', xml, 'guid-1', { lastEtag: '"v1"', replaceEtag: '"x"' });
    expect(calls[0].headers['if-match']).toBe('"x"');
  });
});

describe('checkConnection', () => {
  it('passes when the public address serves the file the key just wrote', async () => {
    let written = '';
    const { ctx } = await context(async call => {
      if (call.method === 'PUT') {
        written = String(call.body);
        return new Response('', { status: 200, headers: { etag: '"c"' } });
      }
      expect(call.url).toMatch(/^https:\/\/music\.example\.com\/msp-connection-check\.txt\?msp-check=/);
      return new Response(written, { status: 200 });
    });
    // This mock writes every PUT, so the conditional probes "went through": the host ignores them.
    await expect(checkConnection(ctx)).resolves.toEqual({ ok: true, etagVisible: true, conditionalWrites: false });
  });

  it('finds a host that honours If-None-Match and If-Match, and one that refuses them', async () => {
    let written = '';
    const honours = await context(async call => {
      if (call.method !== 'PUT') return new Response(written, { status: 200 });
      if (call.headers['if-none-match'] && written) return new Response('', { status: 412 });
      if (call.headers['if-match']) return new Response('', { status: 412 });
      written = String(call.body);
      return new Response('', { status: 200, headers: { etag: '"c"' } });
    });
    await expect(checkConnection(honours.ctx)).resolves.toEqual({ ok: true, etagVisible: true, conditionalWrites: true });
    // The probes rewrite the check file; they never touch another key.
    expect(new Set(honours.calls.filter(c => c.method === 'PUT').map(c => new URL(c.url).pathname))).toEqual(new Set(['/my-bucket/msp-connection-check.txt']));

    let body = '';
    const refuses = await context(async call => {
      if (call.method !== 'PUT') return new Response(body, { status: 200 });
      if (call.headers['if-none-match'] || call.headers['if-match']) return new Response('<Error><Code>NotImplemented</Code></Error>', { status: 501 });
      body = String(call.body);
      return new Response('', { status: 200 });
    });
    await expect(checkConnection(refuses.ctx)).resolves.toEqual({ ok: true, etagVisible: false, conditionalWrites: false });
  });

  it('names the step that failed', async () => {
    const { ctx } = await context(call => (call.method === 'PUT' ? new Response('', { status: 200 }) : new Response('nope', { status: 404 })));
    const result = await checkConnection(ctx);
    expect(result).toMatchObject({ ok: false, step: 'read' });
    const { ctx: denied } = await context(() => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }));
    expect(await checkConnection(denied)).toMatchObject({ ok: false, step: 'write' });
  });
});

describe('feed checks', () => {
  it('reads the podcast:guid', () => {
    expect(feedGuidOf('<podcast:guid> abc-123 </podcast:guid>')).toBe('abc-123');
    expect(feedGuidOf('<rss/>')).toBeNull();
  });

  it('compares the public feed with what was written, ignoring CR', async () => {
    const fetchFn = vi.fn(async () => new Response('a\r\nb', { status: 200 })) as unknown as typeof fetch;
    expect(await checkPublicFeed('https://x/f.xml', 'a\nb', fetchFn)).toBe('same');
    const missing = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    expect(await checkPublicFeed('https://x/f.xml', 'a', missing)).toBe('missing');
  });
});

describe('hosts other than R2', () => {
  const opts = { contentType: 'audio/mpeg', cacheControl: MEDIA_CACHE_CONTROL, payloadHash: 'f'.repeat(64) };

  it('addresses a virtual-hosted bucket as bucket.host and signs that host', async () => {
    expect(locate({ endpoint: 'https://s3.us-west-2.amazonaws.com', bucket: 'my-bucket', addressing: 'virtual' }, 'my album/a.mp3')).toEqual({
      url: 'https://my-bucket.s3.us-west-2.amazonaws.com/my%20album/a.mp3',
      host: 'my-bucket.s3.us-west-2.amazonaws.com',
      path: '/my%20album/a.mp3',
    });
    expect(locate({ endpoint: 'https://s3.us-west-2.amazonaws.com', bucket: 'my-bucket' }, 'a.mp3').url).toBe('https://s3.us-west-2.amazonaws.com/my-bucket/a.mp3');
    const { ctx, calls } = await context(() => new Response('', { status: 200 }), {
      provider: 'aws',
      endpoint: 'https://s3.us-west-2.amazonaws.com',
      region: 'us-west-2',
      addressing: 'virtual',
    });
    await putObject(ctx, 'a.mp3', 'x', opts);
    expect(calls[0].url).toBe('https://my-bucket.s3.us-west-2.amazonaws.com/a.mp3');
    expect(calls[0].headers.authorization).toContain('/us-west-2/s3/aws4_request');
  });

  it('sends a signed public-read ACL only to a host whose preset needs one', async () => {
    const acl = await context(() => new Response('', { status: 200 }), { publicAcl: true });
    await putObject(acl.ctx, 'a.mp3', 'x', opts);
    expect(acl.calls[0].headers['x-amz-acl']).toBe('public-read');
    expect(acl.calls[0].headers.authorization).toContain('x-amz-acl');
    const plain = await context(() => new Response('', { status: 200 }));
    await putObject(plain.ctx, 'a.mp3', 'x', opts);
    expect(plain.calls[0].headers).not.toHaveProperty('x-amz-acl');
  });

  it('sends no condition headers to a host that ignores them', async () => {
    const { ctx, calls } = await context(() => new Response('', { status: 200 }), { conditionalWrites: false });
    await putObject(ctx, 'a.mp3', 'x', { ...opts, ifNoneMatch: true });
    await putObject(ctx, 'a.mp3', 'x', { ...opts, ifMatch: '"e"' });
    expect(calls.every(c => !('if-none-match' in c.headers) && !('if-match' in c.headers))).toBe(true);
  });

  describe('writeFeed without conditional writes: it reads first', () => {
    const xml = '<rss><channel><podcast:guid>guid-1</podcast:guid></channel></rss>';
    const there = (guid: string, etag: string | null) => (call: Call) =>
      call.method === 'GET'
        ? new Response(`<rss><channel><podcast:guid>${guid}</podcast:guid></channel></rss>`, { status: 200, headers: etag ? { etag } : {} })
        : new Response('', { status: 200, headers: { etag: '"new"' } });

    it('writes a feed that is not there yet', async () => {
      const { ctx, calls } = await context(call => (call.method === 'GET' ? new Response('', { status: 404 }) : new Response('', { status: 200, headers: { etag: '"v1"' } })), { conditionalWrites: false });
      await expect(writeFeed(ctx, 'a.xml', xml, 'guid-1', { lastEtag: null })).resolves.toMatchObject({ status: 'written', etag: '"v1"' });
      expect(calls.map(c => c.method)).toEqual(['GET', 'PUT']);
    });

    it('replaces its own last write when the ETag there is still that one', async () => {
      const { ctx, calls } = await context(there('guid-1', '"v1"'), { conditionalWrites: false });
      await expect(writeFeed(ctx, 'a.xml', xml, 'guid-1', { lastEtag: '"v1"' })).resolves.toMatchObject({ status: 'written' });
      expect(calls.map(c => c.method)).toEqual(['GET', 'PUT']);
    });

    it('stops, with no PUT, when another tool wrote the feed or another feed is there', async () => {
      const changed = await context(there('guid-1', '"v9"'), { conditionalWrites: false });
      await expect(writeFeed(changed.ctx, 'a.xml', xml, 'guid-1', { lastEtag: '"v1"' })).resolves.toMatchObject({ status: 'conflict', sameFeed: true, etag: '"v9"' });
      expect(changed.calls.map(c => c.method)).toEqual(['GET']);

      const other = await context(there('guid-OTHER', '"x"'), { conditionalWrites: false });
      await expect(writeFeed(other.ctx, 'a.xml', xml, 'guid-1', { lastEtag: null })).resolves.toMatchObject({ status: 'conflict', sameFeed: false });
      expect(other.calls.map(c => c.method)).toEqual(['GET']);

      // No ETag visible (CORS without ExposeHeaders ETag): MSP can not tell, so it asks.
      const hidden = await context(there('guid-1', null), { conditionalWrites: false });
      await expect(writeFeed(hidden.ctx, 'a.xml', xml, 'guid-1', { lastEtag: '"v1"' })).resolves.toMatchObject({ status: 'conflict', sameFeed: true });
    });
  });
});
