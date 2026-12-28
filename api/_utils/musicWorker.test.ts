import { beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { MUSIC_WORKER } from './musicWorker';

type Worker = { fetch: (request: Request, env: object) => Promise<Response> };
const { default: worker } = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(MUSIC_WORKER).toString('base64')}`) as { default: Worker };

const KEY = 'k'.repeat(43);
const HOUR = 3600_000;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
let stored: Map<string, { text: string; sha256: string; type: string }>;
let env: Record<string, unknown>;
const object = (key: string, range?: { offset: number; length: number }) => {
  const one = stored.get(key);
  return one ? {
    size: one.text.length, httpEtag: '"e"', range, checksums: { toJSON: () => ({ sha256: one.sha256 }) },
    text: async () => one.text, writeHttpMetadata: (headers: Headers) => headers.set('content-type', one.type), body: range ? one.text.slice(range.offset, range.offset + range.length) : one.text
  } : null;
};

beforeEach(() => {
  stored = new Map();
  env = {
    UPLOAD_KEY: KEY, UPLOAD_UNTIL: String(Date.now() + HOUR),
    MUSIC: {
      put: async (key: string, body: ReadableStream | string, { sha256, httpMetadata }: { sha256?: string; httpMetadata?: { contentType: string } } = {}) => {
        const text = await new Response(body).text();
        if (sha256 && sha(text) !== sha256) throw new Error('checksum (10037)');
        stored.set(key, { text, sha256: sha(text), type: httpMetadata?.contentType ?? '' });
      },
      head: async (key: string) => object(key),
      get: async (key: string, { range }: { range?: Headers } = {}) => {
        const wanted = /bytes=(\d+)-(\d+)/.exec(range?.get('range') ?? '');
        if (wanted && stored.has(key) && Number(wanted[1]) >= stored.get(key)!.text.length) throw new Error('get: The requested range is not satisfiable (10039)');
        return object(key, wanted ? { offset: Number(wanted[1]), length: Number(wanted[2]) - Number(wanted[1]) + 1 } : undefined);
      }
    }
  };
});
const ask = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://msp-music.nora.workers.dev/${path}`, init), env);
const put = (path: string, text = 'song', key = KEY, sum = sha(text)) => ask(path, { method: 'PUT', body: text, headers: { authorization: `Bearer ${key}`, 'x-sha256': sum } });
const SONG = 'music/small_hours/01-first-light.mp3';

describe('the program in the storage of the artist', () => {
  it('takes a file with the key, and gives it to everyone', async () => {
    expect((await put(SONG)).status).toBe(201);
    const response = await ask(SONG);
    expect([response.status, await response.text(), response.headers.get('content-type'), response.headers.get('x-sha256')]).toEqual([200, 'song', 'audio/mpeg', sha('song')]);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect((await ask(SONG, { method: 'HEAD' })).headers.get('content-length')).toBe('4');
  });

  it('takes nothing with a wrong key, with an old key, or with no end of the key', async () => {
    expect((await put(SONG, 'song', 'wrong')).status).toBe(401);
    env.UPLOAD_UNTIL = String(Date.now() - 1);
    expect((await put(SONG)).status).toBe(401);
    delete env.UPLOAD_UNTIL;
    expect((await put(SONG)).status).toBe(401);
    expect(stored.size).toBe(0);
  });

  describe('after a sign-out', () => {
    const signOut = (key = KEY) => ask('msp/sign-out', { method: 'POST', body: key, headers: { 'content-length': String(key.length) } });

    it('takes nothing more with that key, and the music stays', async () => {
      await put(SONG);
      expect((await signOut()).status).toBe(200);
      expect((await put(SONG, 'other')).status).toBe(401);
      expect((await signOut()).status).toBe(401);
      expect(await (await ask(SONG)).text()).toBe('song');
      expect([...stored.values()].some(({ text }) => text.includes(KEY))).toBe(false);
      expect((await ask('msp/signed-out')).status).toBe(404);
    });

    it('takes files again with the key of the next sign-in', async () => {
      await signOut();
      env.UPLOAD_KEY = 'n'.repeat(43);
      expect((await put(SONG, 'song', 'n'.repeat(43))).status).toBe(201);
    });

    it.each(['', 'wrong', `${KEY}x`, 'x'.repeat(5000)])('is not for somebody without the key', async key => {
      expect((await signOut(key)).status).toBe(401);
      expect((await put(SONG)).status).toBe(201);
    });
  });

  it('keeps no half file', async () => {
    expect((await put(SONG, 'son', KEY, sha('song'))).status).toBe(422);
    expect((await put(SONG, 'song', KEY, '')).status).toBe(400);
    expect(stored.size).toBe(0);
  });

  it.each(['', 'other.mp3', 'private/a.mp3', 'music/a.html', 'music/a.svg', 'music/.env', 'music/a/b/c.mp3', 'music/a%2F..%2Fb.mp3', 'msp/other.json', 'msp/msp-catalog.mp3', 'msp/msp-catalog.json.mp3', 'msp/a/msp-catalog.json', 'x/msp/msp-catalog.json'])('serves and takes nothing at "%s"', async path => {
    expect((await put(path)).status).toBe(404);
    stored.set(path, { text: 'x', sha256: '', type: 'text/html' });
    expect((await ask(path)).status).toBe(404);
  });

  it('lets a feed run nothing in a browser, and leaves songs alone', async () => {
    await put('music/a/a.xml', '<rss/>');
    await put(SONG);
    expect((await ask('music/a/a.xml')).headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect((await ask(SONG)).headers.has('content-security-policy')).toBe(false);
  });

  it('keeps the list of MSP beside the music, not in it', async () => {
    expect((await put('msp/msp-catalog.json', '{}')).status).toBe(201);
    expect((await ask('msp/msp-catalog.json')).headers.get('content-type')).toBe('application/json');
  });

  it('plays from the middle of a song', async () => {
    await put(SONG, '0123456789');
    const part = await ask(SONG, { headers: { range: 'bytes=2-4' } });
    expect([part.status, await part.text(), part.headers.get('content-range')]).toEqual([206, '234', 'bytes 2-4/10']);
    const past = await ask(SONG, { headers: { range: 'bytes=20-29' } });
    expect([past.status, past.headers.get('content-range')]).toEqual([416, 'bytes */10']);
  });

  describe('with a domain of the artist', () => {
    const at = (host: string, init?: RequestInit) => worker.fetch(new Request(`https://${host}/${SONG}?x=//evil.example`, init), env);
    beforeEach(async () => { await put(SONG); env.HOME = 'music.nora.com'; });

    it.each(['GET', 'HEAD'])('leads from the free address to the same file there, for good (%s)', async method => {
      const response = await at('msp-music.nora.workers.dev', { method });
      expect([response.status, response.headers.get('location')]).toEqual([301, `https://music.nora.com/${SONG}`]);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
    });

    it('gives the file at the domain, and takes files at both', async () => {
      expect(await (await at('music.nora.com')).text()).toBe('song');
      expect((await put(SONG, 'new')).status).toBe(201);
    });

    it.each(['', 'other.mp3', '/evil.example/a.mp3', 'music/a.html'])('leads nowhere from "%s"', async path => {
      expect((await ask(path)).status).toBe(404);
    });
  });

  it('deletes nothing', async () => {
    await put(SONG);
    expect((await ask(SONG, { method: 'DELETE', headers: { authorization: `Bearer ${KEY}` } })).status).toBe(405);
    expect(stored.size).toBe(1);
  });
});
