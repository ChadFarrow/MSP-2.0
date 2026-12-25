// The proof on this Mac: node proof/proof.mjs <client id> <account id>   then open http://localhost:5180
// It holds the token in memory only, never prints it, and stops at every account but the one named.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { AGENT, api, cleanUp, getToken, revoke, setUp, signIn, testAccount } from './cloudflare.mjs';

const PORT = Number(process.env.PORT ?? 5180);
const [, , clientId, accountId] = process.argv;
if (!/^[\w-]{8,100}$/.test(clientId ?? '') || !/^[0-9a-f]{32}$/.test(accountId ?? '')) { console.error('Give the public client ID and the ID of the test account.'); process.exit(1); }
const redirect = `http://localhost:${PORT}/callback`;
const songs = new URL('../public/workshop/', import.meta.url);
const FILES = { 'small-hours/01-first-light.mp3': '01 First Light.mp3', 'small-hours/02-slow-train-home.mp3': '02 Slow Train Home.mp3', 'small-hours/cover.jpg': 'cover.jpg' };
const FEED = 'small-hours/feed.xml';
const lines = [];
const log = text => { lines.push(text); console.log(text); };
let pending, session, state = 'start';

async function connected(code) {
  const got = await getToken({ clientId, redirect, code, verifier: pending.verifier });
  pending = undefined;
  log(`signed in; permissions: ${got.scope}; good for ${got.seconds} s; refresh token: ${got.refresh}`);
  const cf = api(got.token);
  session = { token: got.token, cf, made: new Set() };
  try {
    const id = await testAccount(cf, accountId);
    log('it is the test account, with no program in it');
    session.id = id;
    Object.assign(session, await setUp(cf, id, log, session.made));
    log(`address: ${session.site}`);
    state = 'ready';
  } catch (error) {
    log(error.message);
    state = session.id ? 'failed' : 'stopped';
    if (state === 'stopped') { log(`sign-in ended: ${await revoke(clientId, got.token)}`); session = undefined; }
  }
}

/** Reads the files as music apps do, by their names. */
async function check() {
  const { site } = session;
  const song = `${site}/${Object.keys(FILES)[0]}`;
  const size = (await readFile(new URL(Object.values(FILES)[0], songs))).length;
  const ask = (url, headers = {}, method = 'GET') => fetch(url, { method, headers: { 'user-agent': AGENT, ...headers } });
  const result = (name, good, got) => log(`${good ? 'ok  ' : 'FAIL'} ${name}: ${got}`);
  let r = await ask(song, { range: 'bytes=1000-1999' }); let b = await r.arrayBuffer();
  result('jump in a song', r.status === 206 && b.byteLength === 1000 && r.headers.get('content-range') === `bytes 1000-1999/${size}`, `${r.status} ${r.headers.get('content-range')}`);
  r = await ask(song, { range: `bytes=${size + 5}-` }); await r.arrayBuffer(); result('jump past the end (416, or the whole file)', r.status === 416 || r.status === 200, r.status);
  r = await ask(song, {}, 'HEAD'); result('size and type', r.headers.get('content-length') === String(size) && r.headers.get('content-type') === 'audio/mpeg', `${r.headers.get('content-length')} ${r.headers.get('content-type')}`);
  r = await ask(`${site}/small-hours/no.mp3`); await r.text(); result('a file that is not there', r.status === 404, r.status);
  r = await fetch(song, { method: 'PUT', body: 'x', headers: { authorization: 'Bearer wrong', 'user-agent': AGENT } }); await r.text(); result('upload with a wrong key', r.status === 401, r.status);
  for (const agent of ['Podcastindex.org/1.0', 'Fountain/1.0', 'AppleCoreMedia/1.0.0', 'okhttp/4.12.0', 'node', 'axios/1.7.9', 'Go-http-client/2.0', 'python-requests/2.32.0', 'Python-urllib/3.13', 'curl/8.7.1']) {
    r = await ask(`${site}/${FEED}`, { 'user-agent': agent }); const text = await r.text();
    result(`feed read as ${agent}`, r.status === 200 && text.includes('<rss'), r.status);
  }
}

const page = `<!doctype html><meta charset="utf-8"><title>MSP proof</title><style>body{font:18px/1.5 system-ui;max-width:44rem;margin:3rem auto;padding:0 1rem;background:#0b0b10;color:#eee}button{font:inherit;padding:.6rem 1.2rem;margin:.3rem .3rem .3rem 0}pre{white-space:pre-wrap;background:#181820;padding:1rem;font-size:14px}</style>
<h1>Proof: Connect Cloudflare</h1><p>Use the new Cloudflare account only.</p><div id="do"></div><audio id="a" controls hidden></audio><pre id="log"></pre><script type="module">
const $=id=>document.getElementById(id);const post=p=>fetch(p,{method:'POST'}).then(r=>r.json());
async function show(){const s=await (await fetch('/state')).json();$('log').textContent=s.lines.join('\\n');$('do').innerHTML='';
const b=(t,f)=>{const e=document.createElement('button');e.textContent=t;e.onclick=async()=>{e.disabled=true;await f();show()};$('do').append(e)};
if(['start','stopped','done'].includes(s.state))b('1. Connect Cloudflare',()=>new Promise(()=>location='/connect'));
if(s.state==='ready')b('2. Upload and check',async()=>{for(const [to,from] of Object.entries(s.files)){const f=await (await fetch('/file?'+encodeURIComponent(from))).blob();const t=performance.now();let got;for(let i=0;i<12;i++){try{got=await fetch(s.site+'/'+to,{method:'PUT',headers:{authorization:'Bearer '+s.key},body:f});if(got.status===201)break}catch(e){got={status:String(e)}}await new Promise(r=>setTimeout(r,2500))}await fetch('/note',{method:'POST',body:(got.status===201?'ok  ':'FAIL')+' browser upload '+to+': '+got.status+', '+Math.round(performance.now()-t)+' ms'})}
await post('/check');const a=$('a');a.hidden=false;a.muted=true;a.src=s.site+'/'+Object.keys(s.files)[0];const r=await new Promise(r=>{a.onseeked=()=>r('jumped to '+a.currentTime.toFixed(1)+' s of '+a.duration.toFixed(1));a.onerror=()=>r('error '+a.error?.message);a.onloadedmetadata=()=>a.play().then(()=>{a.currentTime=30},e=>r(String(e)));setTimeout(()=>r('no answer'),15000)});await new Promise(r=>setTimeout(r,800));
await fetch('/note',{method:'POST',body:(r.startsWith('jumped')&&a.currentTime>30.2?'ok  ':'FAIL')+' the browser plays and jumps: '+r})});
if(s.state==='ready'||s.state==='failed')b('3. Delete everything',()=>post('/clean'))}
show()</script>`;

const own = req => (req.headers.host === `localhost:${PORT}`) && (!req.headers.origin || req.headers.origin === `http://localhost:${PORT}`);
createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  const home = () => { res.writeHead(303, { location: '/' }); res.end(); };
  try {
    if (!own(req)) return send(403, {});
    const at = `${req.method} ${url.pathname}`;
    if (at === 'GET /') return send(200, page, 'text/html; charset=utf-8');
    if (at === 'GET /state') return send(200, { state, lines, files: { ...FILES, [FEED]: 'feed.xml' }, ...(state === 'ready' ? { site: session.site, key: session.uploadKey } : {}) });
    if (at === 'GET /connect' && !session) { pending = signIn(clientId, redirect); res.writeHead(303, { location: pending.url }); return res.end(); }
    if (at === 'GET /callback') {
      if (!pending || url.searchParams.get('state') !== pending.state) return send(400, { error: 'This sign-in is not ours.' });
      if (url.searchParams.get('error')) { log(`Cloudflare says: ${url.searchParams.get('error')} ${url.searchParams.get('error_description') ?? ''}`); pending = undefined; return home(); }
      await connected(url.searchParams.get('code'));
      return home();
    }
    if (at === 'GET /file') {
      const name = decodeURIComponent(url.search.slice(1));
      if (name === 'feed.xml') return send(200, `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>MSP proof</title><description>A test file. Not a real feed.</description><itunes:block xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">Yes</itunes:block></channel></rss>`, 'application/xml');
      return Object.values(FILES).includes(name) ? send(200, await readFile(new URL(name, songs)), 'application/octet-stream') : send(404, {});
    }
    if (at === 'POST /note') { let text = ''; for await (const part of req) text += part; log(text.slice(0, 300)); return send(200, {}); }
    if (at === 'POST /check' && state === 'ready') { await check(); return send(200, {}); }
    if (at === 'POST /clean' && session?.id) {
      const failed = await cleanUp(session.cf, session.id, [...Object.keys(FILES), FEED], log, session.made);
      if (!failed.length) { log(`sign-in ended: ${await revoke(clientId, session.token)}`); log('All clean.'); session = undefined; state = 'done'; }
      return send(200, {});
    }
    return send(404, {});
  } catch (error) { log(`FAIL ${error.message}`); send(500, {}); }
}).listen(PORT, 'localhost', () => console.log(`Open http://localhost:${PORT}`));
