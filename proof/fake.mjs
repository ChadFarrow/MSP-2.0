// A small copy of the Cloudflare calls that the proof uses, on this Mac only. CASE: empty | busy | nor2 | two | noscript
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { Miniflare } from 'miniflare';

const CASE = process.env.CASE ?? 'empty';
const A = 'a'.repeat(32);
let challenge, mf, script, subdomain, revoked = false;
const buckets = new Set(CASE === 'busy' ? ['live'] : []);
const read = async req => { const parts = []; for await (const p of req) parts.push(p); return Buffer.concat(parts); };
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:5181');
  const at = `${req.method} ${url.pathname}`;
  const raw = await read(req);
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const good = result => json(200, { success: true, result });
  const bad = (status, code, message) => json(status, { success: false, errors: [{ code, message }] });
  if (at === 'GET /oauth2/auth') {
    challenge = url.searchParams.get('code_challenge');
    const back = new URL(url.searchParams.get('redirect_uri')); back.search = new URLSearchParams({ code: 'c0de', state: url.searchParams.get('state') });
    res.writeHead(303, { location: back.href }); return res.end();
  }
  if (at === 'POST /oauth2/token') {
    const f = new URLSearchParams(raw.toString());
    const fits = createHash('sha256').update(f.get('code_verifier')).digest('base64url') === challenge && f.get('code') === 'c0de';
    return fits ? json(200, { access_token: 'tok', expires_in: 3600, scope: 'x' }) : json(400, { error: 'invalid_grant' });
  }
  if (at === 'POST /oauth2/revoke') { revoked = true; return json(200, {}); }
  if (at === 'GET /left') return json(200, { buckets: [...buckets], script: !!script, revoked });
  if (!['Bearer tok', `Bearer cfut_${'Z9'.repeat(24)}`].includes(req.headers.authorization) || revoked) return bad(401, 10000, 'Authentication error');
  const p = at.replace(`/v4/accounts/${A}`, '');
  if (at === 'GET /v4/accounts') return good(CASE === 'two' ? [{ id: A }, { id: 'b' }] : [{ id: A }]);
  if (p === 'GET /workers/scripts') return good(script ? [{ id: script }] : []);
  if (p === 'GET /r2/buckets') return CASE === 'nor2' ? bad(403, 10042, 'Please enable R2 through the Cloudflare Dashboard.') : good({ buckets: [...buckets].map(name => ({ name })) });
  if (p === 'POST /r2/buckets') { buckets.add(JSON.parse(raw).name); return good({}); }
  if (p === 'GET /workers/subdomain') return subdomain ? good({ subdomain }) : bad(404, 10007, 'no subdomain');
  if (p === 'PUT /workers/subdomain') { ({ subdomain } = JSON.parse(raw)); return good({ subdomain }); }
  if (p.startsWith('PATCH /oauth_clients/')) return good({ redirect_uris: ['http://localhost:5180/callback'], token_endpoint_auth_method: 'none', ...JSON.parse(raw) });
  if (p === 'PUT /workers/scripts/msp-proof-music') {
    if (CASE === 'noscript') return bad(403, undefined, 'No access to the specified resource.');
    const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
    const meta = JSON.parse(await form.get('metadata').text());
    mf = new Miniflare({ port: 5182, host: '127.0.0.1', modules: true, script: await form.get('worker.js').text(), compatibilityDate: meta.compatibility_date,
      r2Buckets: ['MUSIC'], bindings: { UPLOAD_KEY: meta.bindings.find(b => b.name === 'UPLOAD_KEY').text } });
    await mf.ready; script = 'msp-proof-music'; return good({});
  }
  if (p === 'POST /workers/scripts/msp-proof-music/subdomain') return good({ enabled: true });
  if (p === 'DELETE /workers/scripts/msp-proof-music') { script = undefined; return good({}); }
  const object = /^DELETE \/r2\/buckets\/msp-proof-music\/objects\/(.+)$/.exec(p);
  if (object && !mf) return json(200, { success: false, errors: [{ code: 10007, message: 'The specified key does not exist.' }] });
  if (object) { await (await mf.getR2Bucket('MUSIC')).delete(decodeURIComponent(object[1])); return good({}); }
  if (p === 'DELETE /r2/buckets/msp-proof-music') {
    const { objects } = mf ? await (await mf.getR2Bucket('MUSIC')).list() : { objects: [] };
    if (objects.length) return bad(409, 10008, 'The bucket you tried to delete is not empty');
    buckets.delete('msp-proof-music'); await mf?.dispose(); return good({});
  }
  return bad(404, 7003, `not made: ${p}`);
}).listen(5181, '127.0.0.1', () => console.log('fake ready', CASE));
