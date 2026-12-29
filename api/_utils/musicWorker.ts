/**
 * The small program (a Cloudflare Worker) that MSP puts in the ARTIST's own Cloudflare account, for
 * "Add your songs" (/add). It gives the files of one bucket a public address, with jumps in a song
 * (Range), and takes uploads from MSP's page with a key that is new at each sign-in.
 *
 * Tested in a real account on 2026-12-24: Cloudflare's R2 object API behaves as used here.
 *
 * - It reads and writes only keys below `music/`, and MSP's own list `msp/msp-catalog.json`, whatever else is in
 *   the bucket. `music/` has nothing of MSP, so that the artist can take that folder to another place as it is.
 * - HOME is the artist's own domain, once it is connected. The free address (workers.dev) then leads there
 *   for good (301), so that the apps follow the test song. Podcast Index changes its entry on a 301.
 * - UPLOAD_UNTIL ends an upload key, because MSP keeps no sign-in with which it could take the key away. The page can
 *   end it sooner: it posts the key to `msp/sign-out`, and the hash of that key then stands in `msp/signed-out`. One is
 *   enough, because each sign-in makes a new key and the one before is gone.
 * - It is text, not a module of MSP: Cloudflare runs it. Keep it free of backticks and `${`.
 */
export const MUSIC_WORKER = String.raw`
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', jpg: 'image/jpeg', png: 'image/png', xml: 'application/rss+xml; charset=utf-8', json: 'application/json' };
const NAME = /^(?:music\/(?:\w[\w.-]{0,150}\/)?\w[\w.-]{0,150}|msp\/msp-catalog(?=\.json$))\.([a-z0-9]{3,4})$/;

const digest = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const ENDED = 'msp/signed-out';
// The hash of the key, or null when this key may not write.
async function goodKey(given, env) {
  if (!env.UPLOAD_KEY || !(Number(env.UPLOAD_UNTIL) > Date.now())) return null;
  const [a, b] = await Promise.all([digest(given), digest(env.UPLOAD_KEY)]);
  if (a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) !== 0) return null;
  const hash = [...b].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const ended = await env.MUSIC.get(ENDED);
  return ended && (await ended.text()) === hash ? null : hash;
}
async function mayWrite(request, env) {
  const given = request.headers.get('authorization') || '';
  return given.startsWith('Bearer ') && (await goodKey(given.slice(7), env)) !== null;
}

export default {
  async fetch(request, env) {
    const { hostname, pathname } = new URL(request.url);
    const key = pathname.slice(1);
    const headers = new Headers({ 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' });
    const say = (status, text) => new Response(request.method === 'HEAD' ? null : text, { status, headers });

    if (request.method === 'OPTIONS') {
      headers.set('access-control-allow-methods', 'GET, HEAD, PUT');
      headers.set('access-control-allow-headers', 'authorization, content-type, range, x-sha256');
      headers.set('access-control-max-age', '600');
      return new Response(null, { status: 204, headers });
    }
    if (request.method === 'POST' && key === 'msp/sign-out') {
      // The key is the body, so that a page that closes can still send it: a header would need a question first.
      const length = Number(request.headers.get('content-length'));
      const hash = length > 0 && length < 100 ? await goodKey(await request.text(), env) : null;
      if (!hash) return say(401, 'Not allowed');
      await env.MUSIC.put(ENDED, hash);
      return say(200, 'Signed out');
    }
    const type = TYPES[(NAME.exec(key) || [])[1]];
    if (!type) return say(404, 'Not found');

    if (request.method === 'PUT') {
      if (!(await mayWrite(request, env))) return say(401, 'Not allowed');
      const sha256 = request.headers.get('x-sha256') || '';
      if (!/^[0-9a-f]{64}$/.test(sha256)) return say(400, 'No checksum');
      const isText = key.endsWith('.xml') || key.endsWith('.json');
      try {
        await env.MUSIC.put(key, request.body, { sha256, httpMetadata: { contentType: type, cacheControl: isText ? 'public, max-age=60' : 'public, max-age=86400' } });
      } catch (error) {
        return say(422, 'Not stored');
      }
      return say(201, 'Stored');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      headers.set('allow', 'GET, HEAD, PUT');
      return say(405, 'Not allowed');
    }
    if (env.HOME && hostname.endsWith('.workers.dev')) {
      // One hour, because the artist can take another domain later.
      headers.set('cache-control', 'public, max-age=3600');
      headers.set('location', 'https://' + env.HOME + '/' + key);
      return say(301, 'Moved');
    }

    headers.set('access-control-expose-headers', 'content-length, content-range, accept-ranges, etag, x-sha256');
    headers.set('accept-ranges', 'bytes');
    const fill = object => {
      object.writeHttpMetadata(headers);
      // A feed is text for an app. Opened in a browser, it runs nothing on the artist's domain.
      if (type.includes('xml')) headers.set('content-security-policy', "default-src 'none'; sandbox");
      headers.set('etag', object.httpEtag);
      const { sha256 } = object.checksums.toJSON();
      if (sha256) headers.set('x-sha256', sha256);
    };
    if (request.method === 'HEAD') {
      const object = await env.MUSIC.head(key);
      if (!object) return say(404);
      fill(object);
      headers.set('content-length', String(object.size));
      return new Response(null, { headers });
    }
    let object;
    try {
      object = await env.MUSIC.get(key, request.headers.has('if-range') ? {} : { range: request.headers });
    } catch (error) {
      if (!String(error && error.message).endsWith('(10039)')) throw error;
      const head = await env.MUSIC.head(key);
      if (!head) return say(404, 'Not found');
      headers.set('content-range', 'bytes */' + head.size);
      return say(416, 'Range not satisfiable');
    }
    if (!object) return say(404, 'Not found');
    fill(object);
    const { offset, length } = object.range || {};
    const part = typeof offset === 'number' && typeof length === 'number' && length < object.size;
    if (part) headers.set('content-range', 'bytes ' + offset + '-' + (offset + length - 1) + '/' + object.size);
    headers.set('content-length', String(part ? length : object.size));
    return new Response(object.body, { status: part ? 206 : 200, headers });
  }
};
`;
