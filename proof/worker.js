// The small program in the ARTIST's own Cloudflare account. It gives the files of one bucket a public
// address, with jumps in a song (Range), and takes uploads from MSP's page with a key made for one session.
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', jpg: 'image/jpeg', png: 'image/png', xml: 'application/rss+xml; charset=utf-8' };
const NAME = /^([a-z0-9][a-z0-9-]{0,99}\/)?[a-z0-9][a-z0-9.-]{0,150}\.([a-z0-9]{3,4})$/;

const digest = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
async function mayWrite(request, env) {
  const given = request.headers.get('authorization') ?? '';
  if (!env.UPLOAD_KEY || !given.startsWith('Bearer ')) return false;
  const [a, b] = await Promise.all([digest(given.slice(7)), digest(env.UPLOAD_KEY)]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

export default {
  async fetch(request, env) {
    const key = new URL(request.url).pathname.slice(1);
    const headers = new Headers({ 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' });
    const say = (status, text) => new Response(request.method === 'HEAD' ? null : text, { status, headers });

    if (request.method === 'OPTIONS') {
      headers.set('access-control-allow-methods', 'GET, HEAD, PUT');
      headers.set('access-control-allow-headers', 'authorization, content-type, range');
      headers.set('access-control-max-age', '600');
      return new Response(null, { status: 204, headers });
    }
    const type = TYPES[NAME.exec(key)?.[2]];
    if (!type) return say(404, 'Not found');

    if (request.method === 'PUT') {
      if (!(await mayWrite(request, env))) return say(401, 'Not allowed');
      const stored = await env.MUSIC.put(key, request.body, { httpMetadata: { contentType: type, cacheControl: key.endsWith('.xml') ? 'public, max-age=60' : 'public, max-age=86400' } });
      return say(201, String(stored.size));
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') { headers.set('allow', 'GET, HEAD, PUT'); return say(405, 'Not allowed'); }

    headers.set('access-control-expose-headers', 'content-length, content-range, accept-ranges, etag');
    headers.set('accept-ranges', 'bytes');
    const fill = object => { object.writeHttpMetadata(headers); headers.set('etag', object.httpEtag); };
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
      if (!String(error?.message).endsWith('(10039)')) throw error;
      const head = await env.MUSIC.head(key);
      if (!head) return say(404, 'Not found');
      headers.set('content-range', `bytes */${head.size}`);
      return say(416, 'Range not satisfiable');
    }
    if (!object) return say(404, 'Not found');
    fill(object);
    const { offset, length } = object.range ?? {};
    const part = typeof offset === 'number' && typeof length === 'number' && length < object.size;
    if (part) headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('content-length', String(part ? length : object.size));
    return new Response(object.body, { status: part ? 206 : 200, headers });
  }
};
