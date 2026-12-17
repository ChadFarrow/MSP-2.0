import { describe, expect, it } from 'vitest';
import { importS3Secret } from '../s3Sign';
import { checkConnection, copyFile, deleteFile, getText, locateKey, putFile, S3StoreError } from './s3Store';
import type { S3Session } from './s3Store';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  init: RequestInit;
}

/** A fake bucket: path-style keys under /bucket/, public reads at https://pub.example/. */
function fakeBucket() {
  const objects = new Map<string, { body: string; type: string; cache: string }>();
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const method = init.method ?? 'GET';
    calls.push({ method, url, headers, body: init.body, init });
    if (url.startsWith('https://pub.example/')) {
      const object = objects.get(url.slice('https://pub.example/'.length));
      return object ? new Response(object.body) : new Response('', { status: 404 });
    }
    const key = decodeURIComponent(new URL(url).pathname.replace(/^\/bucket\//, ''));
    if (!headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=KEYID/')) return new Response('<Code>AccessDenied</Code>', { status: 403 });
    if (method === 'PUT') {
      const body = init.body instanceof Blob ? await init.body.text() : String(init.body);
      objects.set(key, { body, type: headers['content-type'], cache: headers['cache-control'] });
      return new Response('', { status: 200, headers: { etag: '"e1"' } });
    }
    if (method === 'DELETE') {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    const object = objects.get(key);
    if (!object) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
    return new Response(object.body, { headers: { 'content-type': object.type, 'cache-control': object.cache } });
  }) as typeof fetch;
  return { objects, calls, fetchFn };
}

async function session(fetchFn: typeof fetch): Promise<S3Session> {
  return {
    place: { provider: 'custom', endpoint: 'https://s3.example', bucket: 'bucket', region: 'auto' },
    credentials: { accessKeyId: 'KEYID', secretKey: await importS3Secret('secret') },
    fetchFn,
  };
}

describe('s3Store', () => {
  it('locates a key path-style and virtual-hosted', () => {
    expect(locateKey({ endpoint: 'https://s3.example', bucket: 'b' }, 'a/01 x.mp3').url).toBe('https://s3.example/b/a/01%20x.mp3');
    expect(locateKey({ endpoint: 'https://s3.example', bucket: 'b', addressing: 'virtual' }, 'a/c.jpg').url).toBe('https://b.s3.example/a/c.jpg');
  });

  it('writes, reads, copies and removes, each request signed and with no cookie or redirect', async () => {
    const bucket = fakeBucket();
    const s = await session(bucket.fetchFn);
    await putFile(s, 'a/feed.xml', '<rss/>', 'application/rss+xml', 'public, max-age=60');
    await putFile(s, 'a/01-x.mp3', new Blob(['audio']), 'audio/mpeg', 'public, max-age=300');
    expect(await getText(s, 'a/feed.xml')).toBe('<rss/>');
    await copyFile(s, 'a/01-x.mp3', 'b/01-x.mp3');
    expect(bucket.objects.get('b/01-x.mp3')).toEqual({ body: 'audio', type: 'audio/mpeg', cache: 'public, max-age=300' });
    await deleteFile(s, 'a/01-x.mp3');
    expect(bucket.objects.has('a/01-x.mp3')).toBe(false);
    expect(await getText(s, 'a/01-x.mp3')).toBeNull();
    for (const call of bucket.calls) {
      expect(call.init.credentials).toBe('omit');
      expect(call.init.redirect).toBe('error');
    }
    const mediaPut = bucket.calls.find(c => c.method === 'PUT' && c.url.endsWith('a/01-x.mp3'));
    expect(mediaPut?.headers['x-amz-content-sha256']).toBe('UNSIGNED-PAYLOAD');
  });

  it('turns a refusal into a message with no body', async () => {
    const bucket = fakeBucket();
    const s = await session(bucket.fetchFn);
    s.credentials = { ...s.credentials, accessKeyId: 'WRONG' };
    await expect(putFile(s, 'x', 'y', 'text/plain', 'no-store')).rejects.toThrow(S3StoreError);
    await expect(putFile(s, 'x', 'y', 'text/plain', 'no-store')).rejects.toMatchObject({ kind: 'auth' });
  });

  it('checks the connection: write, public read, remove', async () => {
    const bucket = fakeBucket();
    const s = await session(bucket.fetchFn);
    expect(await checkConnection(s, 'music/msp-studio-check.txt', 'https://pub.example/music/msp-studio-check.txt')).toEqual({ ok: true });
    expect(bucket.objects.size).toBe(0);
    const wrong = await checkConnection(s, 'music/msp-studio-check.txt', 'https://pub.example/other/msp-studio-check.txt');
    expect(wrong).toMatchObject({ ok: false, step: 'public-read' });
    expect(bucket.objects.size).toBe(0);
  });
});
