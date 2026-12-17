#!/usr/bin/env node
// End-to-end test of "Studio's way" (docs/studio-parity.md) in a real browser,
// with nothing reaching production and no real storage account.
//
// It drives the dev server with headless Chrome over CDP and checks:
//   1. the host fee notice and "Leave Out the Fee";
//   2. adding an "Upload it yourself" host and an S3 host (with its key);
//   3. release A on the hand host: Copy the Files Here, short names,
//      Make the .zip, unzip into a local web folder, Check the Addresses;
//   4. release B on the S3 host: Add Tracks from this computer, Write;
//   5. "Changed outside MSP": Use the Hosted File, then Keep My Copy;
//   6. a change of the S3 host's folder (copies, pointer file, old copies gone);
//   7. a change of the hand host's public address (the .zip of new feeds and
//      pointer files), then Check the Addresses on both hosts;
//   8. which hosts the page talked to (only 127.0.0.1).
//
// Every /api request of the page is answered here (CDP Fetch): /api/proxy-feed
// reads a 127.0.0.1 address itself, everything else gets a 503. The dev server
// proxies /api to production, so nothing may pass through.
//
// Needs:
//   - the dev server:  ./node_modules/.bin/vite --host 127.0.0.1 --port 5150 --strictPort
//   - a local S3 server (throwaway keys, never a real host), for example:
//       docker run -d --name msp-studio-test-s3 --memory 1g --cpus 1 -p 127.0.0.1:5152:7070 \
//         --tmpfs /data:rw,size=512m,mode=1777 versity/versitygw:latest \
//         --access "$S3_KEY_ID" --secret "$S3_SECRET" --region auto posix /data
//   - `unzip` on the PATH.
// Run:
//   APP=http://127.0.0.1:5150 S3=http://127.0.0.1:5152 S3_KEY_ID=… S3_SECRET=… \
//     OUT=<scratch folder> node tools/e2e-studio.mjs
// It serves the hand host on 127.0.0.1:5153 itself. Chrome: headless, muted,
// its own profile, closed and deleted at the end (global "Stop what you start").
import { spawn, execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const APP = (process.env.APP ?? 'http://127.0.0.1:5150').replace(/\/$/, '');
const S3 = (process.env.S3 ?? 'http://127.0.0.1:5152').replace(/\/$/, '');
const { S3_KEY_ID, S3_SECRET } = process.env;
const OUT = process.env.OUT;
const SITE_PORT = Number(process.env.SITE_PORT ?? 5153);
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const BUCKET = 'msp-studio';
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
if (!LOCAL.test(APP) || !LOCAL.test(S3)) { console.error('APP and S3 must be local addresses.'); process.exit(2); }
if (!S3_KEY_ID || !S3_SECRET || !OUT) { console.error('Set S3_KEY_ID, S3_SECRET and OUT.'); process.exit(2); }

const WWW = join(OUT, 'www');
const DOWNLOADS = join(OUT, 'downloads');
const SHOTS = join(OUT, 'shots');
for (const dir of [WWW, DOWNLOADS, SHOTS]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); }

const wait = ms => new Promise(r => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? `  — ${detail}` : ''}`);
}

// ---------- test media ----------
function wav(seconds, hz) {
  const rate = 8000;
  const samples = rate * seconds;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

mkdirSync(join(WWW, 'oldhost'), { recursive: true });
writeFileSync(join(WWW, 'oldhost', 'song1.wav'), wav(2, 440));
writeFileSync(join(WWW, 'oldhost', 'song2.wav'), wav(1, 660));
writeFileSync(join(WWW, 'oldhost', 'art.png'), PNG);
const LOCAL_FILES = join(OUT, 'local-files');
rmSync(LOCAL_FILES, { recursive: true, force: true });
mkdirSync(LOCAL_FILES, { recursive: true });
writeFileSync(join(LOCAL_FILES, '01 Night Drive.wav'), wav(1, 330));
writeFileSync(join(LOCAL_FILES, '02 Morning Light.wav'), wav(1, 550));
writeFileSync(join(LOCAL_FILES, 'Front.png'), PNG);
writeFileSync(join(LOCAL_FILES, '.DS_Store'), 'junk');

// ---------- the hand host: a static server with CORS ----------
const TYPES = { '.xml': 'application/rss+xml', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const site = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, SITE).pathname);
  const file = join(WWW, path);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!file.startsWith(WWW) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  const body = readFileSync(file);
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
});
await new Promise(r => site.listen(SITE_PORT, '127.0.0.1', r));

// ---------- a minimal S3 signer, for setup and for changes "outside MSP" ----------
const sha256 = data => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
async function s3(method, path, { query = '', body = '', headers = {} } = {}) {
  const endpoint = new URL(S3);
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8);
  const all = { ...headers, host: endpoint.host, 'x-amz-date': amzDate, 'x-amz-content-sha256': sha256(body) };
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const names = Object.keys(lower).sort();
  const canonical = [method, path, query, names.map(n => `${n}:${lower[n].trim()}\n`).join(''), names.join(';'), lower['x-amz-content-sha256']].join('\n');
  const scope = `${date}/auto/s3/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${S3_SECRET}`, date), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')).digest('hex');
  delete lower.host;
  lower.authorization = `AWS4-HMAC-SHA256 Credential=${S3_KEY_ID}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  const response = await fetch(`${S3}${path}${query ? `?${query}` : ''}`, { method, headers: lower, body: body || undefined });
  return { status: response.status, text: await response.text() };
}
// The same rule as STUDIO_CORS_POLICY in src/utils/studio/s3Store.ts (keep them in step).
const CORS = '<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule><AllowedOrigin>*</AllowedOrigin>'
  + ['GET', 'HEAD', 'PUT', 'DELETE'].map(m => `<AllowedMethod>${m}</AllowedMethod>`).join('')
  + ['range', 'authorization', 'x-amz-date', 'x-amz-content-sha256', 'content-type', 'cache-control', 'if-match', 'if-none-match', 'x-amz-acl'].map(h => `<AllowedHeader>${h}</AllowedHeader>`).join('')
  + ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified'].map(h => `<ExposeHeader>${h}</ExposeHeader>`).join('')
  + '<MaxAgeSeconds>86400</MaxAgeSeconds></CORSRule></CORSConfiguration>';
{
  const made = await s3('PUT', `/${BUCKET}`, { body: '<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>auto</LocationConstraint></CreateBucketConfiguration>' });
  const cors = await s3('PUT', `/${BUCKET}`, { query: 'cors=', body: CORS, headers: { 'content-md5': createHash('md5').update(CORS).digest('base64'), 'content-type': 'application/xml' } });
  const policy = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: '*', Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${BUCKET}/*`] }] });
  const pol = await s3('PUT', `/${BUCKET}`, { query: 'policy=', body: policy, headers: { 'content-type': 'application/json' } });
  check('local S3: bucket, CORS rule and public read', [200, 409].includes(made.status) && cors.status < 300 && pol.status < 300, `${made.status} ${cors.status} ${pol.status}`);
}
const publicGet = async path => { const r = await fetch(`${S3}/${BUCKET}/${path}`, { cache: 'no-store' }); return { status: r.status, text: r.status === 200 ? await r.text() : '' }; };

// ---------- Chrome over CDP ----------
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = join(process.env.TMPDIR || tmpdir(), `chrome-${process.env.CLAUDE_CODE_SESSION_ID || process.pid}-studio`);
rmSync(profile, { recursive: true, force: true });
const chrome = spawn(CHROME, ['--headless=new', '--mute-audio', '--disable-features=MacAppCodeSignClone', `--user-data-dir=${profile}`,
  '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
const exited = new Promise(r => chrome.once('exit', r));
let ws; let nextId = 1; let sid;
const pendingCalls = new Map();
const handlers = [];
const send = (method, params = {}, sessionId = sid) => new Promise((resolve, reject) => {
  const id = nextId++;
  pendingCalls.set(id, { resolve, reject, method });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
async function cleanup() {
  try { if (ws?.readyState === WebSocket.OPEN) await Promise.race([send('Browser.close', {}, undefined), wait(3000)]); } catch { /* closing */ }
  await Promise.race([exited, wait(5000)]);
  if (chrome.exitCode === null && chrome.signalCode === null) { chrome.kill('SIGTERM'); await Promise.race([exited, wait(3000)]); }
  rmSync(profile, { recursive: true, force: true });
  await new Promise(r => site.close(r));
}

const contacted = new Set();
const stubbed = [];
const downloads = [];
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await wait(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pendingCalls.has(msg.id)) {
      const p = pendingCalls.get(msg.id); pendingCalls.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`)); else p.resolve(msg.result);
    } else if (msg.method) handlers.filter(h => h.method === msg.method).forEach(h => h.fn(msg.params));
  };
  const on = (method, fn) => handlers.push({ method, fn });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, undefined);
  ({ sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true }, undefined));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: DOWNLOADS, eventsEnabled: true }, undefined);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  on('Network.requestWillBeSent', p => { try { contacted.add(new URL(p.request.url).origin); } catch { /* data: */ } });
  on('Page.javascriptDialogOpening', () => { void send('Page.handleJavaScriptDialog', { accept: true }); });
  on('Browser.downloadProgress', p => { if (p.state === 'completed') downloads.push(p.guid); });
  on('Browser.downloadWillBegin', p => { downloads.names = { ...(downloads.names ?? {}), [p.guid]: p.suggestedFilename }; });
  on('Runtime.exceptionThrown', p => console.log('page exception:', p.exceptionDetails.exception?.description?.split('\n')[0]));

  // Every /api request is answered here.
  await send('Fetch.enable', { patterns: [{ urlPattern: `${APP}/api/*` }] });
  on('Fetch.requestPaused', async p => {
    const url = new URL(p.request.url);
    if (url.pathname === '/api/proxy-feed' && p.request.method === 'GET') {
      const target = url.searchParams.get('url') ?? '';
      if (/^http:\/\/127\.0\.0\.1:\d+\//.test(target)) {
        const r = await fetch(target, { cache: 'no-store' });
        if (r.ok) {
          const body = Buffer.from(await r.text()).toString('base64');
          await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/xml' }], body });
          return;
        }
        const body = Buffer.from(JSON.stringify({ error: 'upstream', code: 'upstream-error', status: r.status })).toString('base64');
        await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 502, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body });
        return;
      }
    }
    stubbed.push(`${p.request.method} ${url.pathname}`);
    const body = Buffer.from(JSON.stringify({ error: 'stubbed in the e2e test' })).toString('base64');
    await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body });
  });

  const evaluate = async (expression, { awaitPromise = true } = {}) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`evaluate: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const until = async (expression, what, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await evaluate(expression)) return true; await wait(150); }
    throw new Error(`Timed out: ${what}`);
  };
  // Page helpers, defined once per load.
  const HELPERS = `
    window.$t = (sel, text) => [...document.querySelectorAll(sel)].find(el => el.textContent.trim().includes(text));
    window.$click = (sel, text) => { const el = text ? $t(sel, text) : document.querySelector(sel); if (!el) throw new Error('no ' + sel + ' ' + (text||'')); el.click(); return true; };
    window.$set = (sel, value) => { const el = document.querySelector(sel); if (!el) throw new Error('no ' + sel);
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; };
    window.$text = sel => document.querySelector(sel)?.textContent ?? '';
    true;`;
  const load = async () => {
    const loaded = new Promise(r => { const h = { method: 'Page.loadEventFired', fn: () => { handlers.splice(handlers.indexOf(h), 1); r(); } }; handlers.push(h); });
    await send('Page.navigate', { url: `${APP}/` });
    await Promise.race([loaded, wait(15000)]);
    await wait(1000);
    await evaluate(HELPERS);
  };
  const shot = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const viewFeed = async () => {
    await evaluate(`$click('button[title="View Feed"]')`);
    await until(`!!document.querySelector('.modal pre')`, 'View Feed');
    const xml = await evaluate(`document.querySelector('.modal pre').textContent`);
    await evaluate(`$click('.modal .modal-header button[aria-label="Close"]')`);
    return xml;
  };
  const importFeed = async xml => {
    await evaluate(`$click('button[title="Import"]')`);
    await until(`!!document.querySelector('.modal select')`, 'Import modal');
    await evaluate(`$set('.modal select', 'paste')`);
    await until(`!!document.querySelector('.modal textarea')`, 'paste box');
    await evaluate(`$set('.modal textarea', ${JSON.stringify(xml)})`);
    await evaluate(`$click('.modal button', 'Import Feed')`);
    await until(`!document.querySelector('.modal textarea')`, 'import done');
    await wait(500);
  };
  const waitDownload = async (count, ms = 15000) => {
    const end = Date.now() + ms;
    while (downloads.length < count && Date.now() < end) await wait(150);
    if (downloads.length < count) throw new Error('No download');
    const guid = downloads[count - 1];
    return { path: join(DOWNLOADS, guid), name: downloads.names?.[guid] };
  };
  const openSection = async () => {
    await evaluate(`(() => { const h = $t('.section-header', 'File Host'); const c = h.parentElement.querySelector('.section-content'); if (c.classList.contains('collapsed')) h.click(); return true; })()`);
  };
  const openFileHosts = async () => {
    await evaluate(`$click('button[aria-label="Menu"]')`);
    await evaluate(`$click('.dropdown-item', 'File Hosts')`);
    await until(`!!document.querySelector('.studio-modal')`, 'File hosts window');
  };
  const toSection = () => evaluate(`$t('.section-header', 'File Host').scrollIntoView({ block: 'start' }); true`);
  const closeModal = () => evaluate(`$click('.studio-modal .modal-header button[aria-label="Close"]')`);

  // ---------- start: a fresh profile, beta on ----------
  await load();
  await evaluate(`localStorage.setItem('msp2-welcome-seen', 'true'); localStorage.setItem('msp-show-beta', 'true'); true`);
  await load();

  // ---------- 1. the host fee ----------
  const GUID_A = '0f6c2c7e-6a4e-4d33-9d36-6a1f0b6c2a11';
  const feedA = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
<title>Test Album</title><description>An album copied from another host.</description><link>https://example.com/</link>
<language>en</language><itunes:author>Test Artist</itunes:author><podcast:guid>${GUID_A}</podcast:guid><podcast:medium>music</podcast:medium>
<itunes:image href="${SITE}/oldhost/art.png"/><image><url>${SITE}/oldhost/art.png</url><title>Test Album</title><link>https://example.com/</link></image>
<podcast:value type="lightning" method="lnaddress">
<podcast:valueRecipient name="Test Artist" type="lnaddress" address="artist@example.com" split="90"/>
<podcast:valueRecipient name="Wavlake" type="lnaddress" address="wavlake@wavlake.com" split="10"/>
</podcast:value>
<item><title>First Song</title><guid isPermaLink="false">track-a-1</guid><description>One</description><pubDate>Mon, 01 Dec 2025 00:00:00 GMT</pubDate>
<enclosure url="${SITE}/oldhost/song1.wav" length="32044" type="audio/wav"/><itunes:duration>00:00:02</itunes:duration></item>
<item><title>Second Song</title><guid isPermaLink="false">track-a-2</guid><description>Two</description><pubDate>Mon, 01 Dec 2025 00:01:00 GMT</pubDate>
<enclosure url="${SITE}/oldhost/song2.wav" length="16044" type="audio/wav"/><itunes:duration>00:00:01</itunes:duration>
<podcast:value type="lightning" method="lnaddress">
<podcast:valueRecipient name="Test Artist" type="lnaddress" address="artist@example.com" split="95"/>
<podcast:valueRecipient name="Wavlake" type="lnaddress" address="wavlake@wavlake.com" split="5"/>
</podcast:value></item>
</channel></rss>`;
  await importFeed(feedA);
  await until(`!!document.querySelector('.studio-fee')`, 'fee notice');
  const feeText = await evaluate(`$text('.studio-fee')`);
  check('fee notice names the Wavlake fee and its shares', feeText.includes('Wavlake fee, 5–10 %') && feeText.includes('in 1 track'), feeText);
  await shot('1-fee-notice');
  await evaluate(`$click('.studio-fee button', 'Leave Out the Fee')`);
  await until(`!document.querySelector('.studio-fee .studio-fee-list')`, 'fee left out');
  const xmlNoFee = await viewFeed();
  check('Leave Out the Fee removes the row from the album and the track', !xmlNoFee.includes('wavlake@wavlake.com') && xmlNoFee.includes('address="artist@example.com" split="95"'),
    (xmlNoFee.match(/<podcast:valueRecipient[^>]*>/g) ?? []).join('\n'));

  // ---------- 2. two hosts ----------
  await openFileHosts();
  await evaluate(`$click('.studio-modal button', 'Add a File Host')`);
  await until(`!!document.querySelector('#studio-base')`, 'add form');
  await evaluate(`$set('#studio-host-name', 'My website'); $set('#studio-base', '${SITE}/site/')`);
  await evaluate(`$click('.studio-modal button', 'Add the Host')`);
  await until(`!!$t('.studio-host h3', 'My website')`, 'hand host listed');
  check('an Upload it yourself host is added', true);

  await evaluate(`$click('.studio-modal button', 'Add a File Host')`);
  await until(`!!document.querySelector('#studio-base')`, 'add form 2');
  await evaluate(`$t('.studio-kind', 'S3 or R2').querySelector('input').click()`);
  await until(`!!document.querySelector('#studio-api')`, 'S3 fields');
  await evaluate(`$set('#studio-host-name', 'Test bucket'); $set('#studio-api', '${S3}/${BUCKET}'); $set('#studio-base', '${S3}/${BUCKET}/')`);
  await evaluate(`$click('.studio-modal button', 'Add the Host')`);
  await until(`!!document.querySelector('#studio-key-id')`, 'key form');
  await evaluate(`$set('#studio-key-id', 'WRONGKEY'); document.querySelector('#studio-secret').value = 'wrong'; true`);
  await evaluate(`$click('.studio-modal button', 'Use the Key')`);
  await until(`!!document.querySelector('.studio-modal .studio-error')`, 'wrong key refused');
  check('a wrong key is refused with a message', (await evaluate(`$text('.studio-modal .studio-error')`)).includes('could not write'));
  await evaluate(`$set('#studio-key-id', ${JSON.stringify(S3_KEY_ID)}); document.querySelector('#studio-secret').value = ${JSON.stringify(S3_SECRET)}; true`);
  await evaluate(`$click('.studio-modal button', 'Use the Key')`);
  await until(`!!$t('.studio-host h3', 'Test bucket') && !!$t('.studio-modal button', 'Lock')`, 'S3 host unlocked', 20000);
  check('an S3 host is added and its key checked (write, public read, remove)', (await publicGet('msp-studio-check.txt')).status === 404);
  check('the secret is not in localStorage', !(await evaluate(`JSON.stringify(localStorage)`)).includes(S3_SECRET));
  await closeModal();

  // ---------- 3. release A on the hand host ----------
  await openSection();
  await until(`!!document.querySelector('#studio-release-host')`, 'section');
  const feedUrlA = await evaluate(`$text('.studio-feed-url')`);
  check('the feed address follows artist/album/album.xml', feedUrlA === `${SITE}/site/test-artist/test-album/test-album.xml`, feedUrlA);
  await evaluate(`$click('.studio-drop button', 'Copy 3 Files Here')`);
  await until(`!!document.querySelector('.studio-table')`, 'copy plan');
  const planA = await evaluate(`[...document.querySelectorAll('.studio-table tbody tr')].map(r => r.children[1].textContent)`);
  check('copied files get short names in the release folder',
    JSON.stringify(planA.sort()) === JSON.stringify(['test-artist/test-album/01-first-song.wav', 'test-artist/test-album/02-second-song.wav', 'test-artist/test-album/cover.png']), JSON.stringify(planA));
  await evaluate(`$click('.studio-plan-box button', 'Add')`);
  await wait(800);
  await toSection();
  await shot('3-editor-section-hand-host');
  await evaluate(`$click('.studio-section button', 'Make the .zip')`);
  const zipA = await waitDownload(1);
  check('Make the .zip downloads test-album.zip', zipA.name === 'test-album.zip', zipA.name);
  const listing = execFileSync('unzip', ['-Z1', zipA.path], { encoding: 'utf8' }).trim().split('\n').sort();
  check('the .zip holds the layout', JSON.stringify(listing) === JSON.stringify(['test-artist/test-album/01-first-song.wav', 'test-artist/test-album/02-second-song.wav', 'test-artist/test-album/cover.png', 'test-artist/test-album/test-album.xml']), listing.join(', '));
  const xmlA = await viewFeed();
  check('the editor has the new addresses', xmlA.includes(`${SITE}/site/test-artist/test-album/01-first-song.wav`) && xmlA.includes(`${SITE}/site/test-artist/test-album/cover.png`));
  // Check before the upload: everything is missing.
  await evaluate(`$click('.studio-section button', 'Check the Addresses')`);
  await until(`document.querySelectorAll('.studio-section .studio-status').length === 4`, 'check results');
  check('Check the Addresses before the upload: all missing', (await evaluate(`[...document.querySelectorAll('.studio-section .studio-status')].every(s => s.textContent.includes('Missing'))`)));
  // The artist uploads: unzip into the web folder.
  mkdirSync(join(WWW, 'site'), { recursive: true });
  execFileSync('unzip', ['-o', '-q', zipA.path, '-d', join(WWW, 'site')]);
  await evaluate(`$click('.studio-section button', 'Check the Addresses')`);
  await until(`[...document.querySelectorAll('.studio-section .studio-status')].length === 4 && [...document.querySelectorAll('.studio-section .studio-status')].every(s => !s.textContent.includes('Missing'))`, 'check after upload');
  const statusesA = await evaluate(`[...document.querySelectorAll('.studio-section .studio-status')].map(s => s.textContent)`);
  check('Check the Addresses after the upload: all there', statusesA.every(s => s.includes('There')), statusesA.join(', '));
  const hostedA = readFileSync(join(WWW, 'site/test-artist/test-album/test-album.xml'), 'utf8');
  check('the written feed has its own self link and keeps its GUIDs', hostedA.includes(`<atom:link href="${SITE}/site/test-artist/test-album/test-album.xml" rel="self"`) && hostedA.includes(GUID_A) && hostedA.includes('track-a-2'));

  // ---------- 4. release B on the S3 host ----------
  const GUID_B = '7b0d8a52-2c55-4f0e-9a43-3f1c2b9d6e22';
  const feedB = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel><title>Second Album</title><description>A new release.</description><link>https://example.com/</link><language>en</language>
<itunes:author>Test Artist</itunes:author><podcast:guid>${GUID_B}</podcast:guid><podcast:medium>music</podcast:medium>
<podcast:value type="lightning" method="lnaddress"><podcast:valueRecipient name="Test Artist" type="lnaddress" address="artist@example.com" split="100"/></podcast:value>
<item><title>Night Drive</title><guid isPermaLink="false">track-b-1</guid><description>One</description><pubDate>Mon, 01 Dec 2025 00:00:00 GMT</pubDate>
<enclosure url="" length="0" type="audio/mpeg"/></item>
</channel></rss>`;
  await importFeed(feedB);
  await openSection();
  await evaluate(`$set('#studio-release-host', [...document.querySelectorAll('#studio-release-host option')].find(o => o.textContent.includes('Test bucket')).value)`);
  await until(`$text('.studio-feed-url') === '${S3}/${BUCKET}/test-artist/second-album/second-album.xml'`, 'S3 feed address');
  const { root } = await send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '.studio-drop input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId, files: readdirSync(LOCAL_FILES).map(f => join(LOCAL_FILES, f)) });
  await until(`!!document.querySelector('.studio-table')`, 'add plan');
  const planB = await evaluate(`[...document.querySelectorAll('.studio-table tbody tr')].map(r => [r.children[0].textContent, r.children[1].textContent, r.children[2].textContent].join(' | '))`);
  check('Add Tracks: songs in name order, a new track, the cover by name, junk skipped',
    planB.some(r => r.startsWith('01 Night Drive.wav | test-artist/second-album/01-night-drive.wav | 1. Night Drive'))
    && planB.some(r => r.startsWith('02 Morning Light.wav | test-artist/second-album/02-morning-light.wav | New track 2: Morning Light'))
    && planB.some(r => r.startsWith('Front.png | test-artist/second-album/cover.png | Cover'))
    && planB.some(r => r.startsWith('.DS_Store | Not a music file')), planB.join('\n'));
  await evaluate(`$click('.studio-plan-box button', 'Add')`);
  await wait(1200);
  check('the new track is in the editor', (await evaluate(`document.querySelectorAll('.track-list > .repeatable-item').length`)) === 2);
  await evaluate(`$click('.studio-section button', 'Write to Test bucket')`);
  await until(`!!document.querySelector('.studio-section .studio-ok') || !!document.querySelector('.studio-section .studio-error')`, 'S3 write', 20000);
  const writeError = await evaluate(`$text('.studio-section .studio-error')`);
  check('Write to the S3 host works', !writeError, writeError);
  const feedOnS3 = await publicGet('test-artist/second-album/second-album.xml');
  check('the feed is in the bucket, with the files', feedOnS3.status === 200
    && feedOnS3.text.includes(`${S3}/${BUCKET}/test-artist/second-album/01-night-drive.wav`)
    && feedOnS3.text.includes(`${S3}/${BUCKET}/test-artist/second-album/02-morning-light.wav`)
    && (await publicGet('test-artist/second-album/cover.png')).status === 200);
  check('the song length was read from the file', /<itunes:duration>00:00:01<\/itunes:duration>/.test(feedOnS3.text));
  await toSection();
  await shot('4-editor-section-s3');

  // ---------- 5. changed outside MSP ----------
  const outside = feedOnS3.text.replace('<title>Second Album</title>', '<title>Second Album (edited outside)</title>')
    .replace(/<lastBuildDate>[^<]*<\/lastBuildDate>/, `<lastBuildDate>${new Date(Date.now() + 3600_000).toUTCString()}</lastBuildDate>`);
  await s3('PUT', `/${BUCKET}/test-artist/second-album/second-album.xml`, { body: outside, headers: { 'content-type': 'application/rss+xml' } });
  await evaluate(`$click('.studio-section button', 'Write to Test bucket')`);
  await until(`!!document.querySelector('.studio-conflict')`, 'conflict');
  const conflictText = await evaluate(`$text('.studio-conflict')`);
  check('Changed outside MSP: the mark says which file is newer', conflictText.includes('Changed outside MSP') && conflictText.includes('The hosted file is newer.'), conflictText);
  await toSection();
  await shot('5-changed-outside');
  await evaluate(`$click('.studio-conflict button', 'Use the Hosted File')`);
  await wait(800);
  const xmlUsed = await viewFeed();
  check('Use the Hosted File opens the hosted copy', xmlUsed.includes('Second Album (edited outside)'));
  const outside2 = outside.replace('(edited outside)', '(edited outside again)');
  await s3('PUT', `/${BUCKET}/test-artist/second-album/second-album.xml`, { body: outside2, headers: { 'content-type': 'application/rss+xml' } });
  await evaluate(`$click('.studio-section button', 'Write to Test bucket')`);
  await until(`!!document.querySelector('.studio-conflict')`, 'conflict 2');
  await evaluate(`$click('.studio-conflict button', 'Keep My Copy')`);
  await until(`!document.querySelector('.studio-conflict') && !!document.querySelector('.studio-section .studio-ok')`, 'kept');
  const kept = await publicGet('test-artist/second-album/second-album.xml');
  check('Keep My Copy writes MSP\'s copy over the outside edit', kept.text.includes('Second Album (edited outside)') && !kept.text.includes('again'));

  // ---------- 6. change the S3 host's folder ----------
  await openFileHosts();
  await evaluate(`$t('.studio-host', 'Test bucket').querySelector('button').click()`);
  await until(`!!document.querySelector('#studio-set-folder')`, 'settings');
  await evaluate(`$set('#studio-set-folder', 'music')`);
  await evaluate(`$click('.studio-modal button', 'Review the Change')`);
  await until(`!!$t('.studio-modal h3', 'Review')`, 'review');
  await shot('6-review-folder-change');
  await evaluate(`$click('.studio-modal button', 'Make the Change')`);
  await until(`!!document.querySelector('.studio-modal .studio-ok') || !!document.querySelector('.studio-modal .studio-error')`, 'move done', 30000);
  check('the folder change runs with no error', !(await evaluate(`$text('.studio-modal .studio-error')`)), await evaluate(`$text('.studio-modal .studio-error')`));
  const movedFeed = await publicGet('music/test-artist/second-album/second-album.xml');
  check('the feed is in the new folder with new addresses', movedFeed.status === 200 && movedFeed.text.includes(`${S3}/${BUCKET}/music/test-artist/second-album/01-night-drive.wav`) && !movedFeed.text.includes(`${BUCKET}/test-artist/`));
  const pointer = await publicGet('test-artist/second-album/second-album.xml');
  check('the old feed address holds a pointer file', pointer.text.includes(`<itunes:new-feed-url>${S3}/${BUCKET}/music/test-artist/second-album/second-album.xml</itunes:new-feed-url>`) && pointer.text.includes(GUID_B) && pointer.text.includes('track-b-1'));
  check('the old songs and art are removed, the new ones are there',
    (await publicGet('test-artist/second-album/01-night-drive.wav')).status === 404 && (await publicGet('test-artist/second-album/cover.png')).status === 404
    && (await publicGet('music/test-artist/second-album/01-night-drive.wav')).status === 200);
  await evaluate(`$click('.studio-modal button', 'Done')`);
  await closeModal();
  const xmlAfterMove = await viewFeed();
  check('the release open in the editor has the new addresses', xmlAfterMove.includes(`${BUCKET}/music/test-artist/second-album/01-night-drive.wav`));

  // ---------- 7. change the hand host's public address ----------
  await openFileHosts();
  await evaluate(`$t('.studio-host', 'My website').querySelector('button').click()`);
  await until(`!!document.querySelector('#studio-set-base')`, 'settings 2');
  await evaluate(`$set('#studio-set-base', '${SITE}/site2/')`);
  await evaluate(`$click('.studio-modal button', 'Review the Change')`);
  await until(`!!$t('.studio-modal h3', 'Review')`, 'review 2');
  await evaluate(`$click('.studio-modal button', 'Make the Change')`);
  await until(`!!$t('.studio-modal button', 'Download the .zip')`, 'zip offered', 20000);
  await evaluate(`$click('.studio-modal button', 'Download the .zip')`);
  const zipMove = await waitDownload(2);
  const moveListing = execFileSync('unzip', ['-Z1', zipMove.path], { encoding: 'utf8' }).trim().split('\n').sort();
  check('the address change gives new feeds and pointer files', JSON.stringify(moveListing) === JSON.stringify(['README.txt', 'new-address/test-artist/test-album/test-album.xml', 'old-address/test-artist/test-album/test-album.xml']), moveListing.join(', '));
  const unpacked = join(OUT, 'unpacked');
  rmSync(unpacked, { recursive: true, force: true });
  execFileSync('unzip', ['-o', '-q', zipMove.path, '-d', unpacked]);
  const pointerA = readFileSync(join(unpacked, 'old-address/test-artist/test-album/test-album.xml'), 'utf8');
  check('the pointer names the new address and keeps the GUIDs', pointerA.includes(`<itunes:new-feed-url>${SITE}/site2/test-artist/test-album/test-album.xml</itunes:new-feed-url>`) && pointerA.includes(GUID_A) && pointerA.includes('track-a-1'));
  // The artist's site now answers at the new address too; they upload both parts.
  cpSync(join(WWW, 'site'), join(WWW, 'site2'), { recursive: true });
  cpSync(join(unpacked, 'new-address'), join(WWW, 'site2'), { recursive: true });
  cpSync(join(unpacked, 'old-address'), join(WWW, 'site'), { recursive: true });
  await evaluate(`$click('.studio-modal button', 'Done')`);
  await until(`!!$t('.studio-host h3', 'My website')`, 'list again');
  for (const name of ['My website', 'Test bucket']) {
    await evaluate(`[...$t('.studio-host', ${JSON.stringify(name)}).querySelectorAll('button')].find(b => b.textContent.includes('Check the Addresses')).click()`);
  }
  await until(`[...document.querySelectorAll('.studio-host .studio-status')].length === 8`, 'all checked', 20000);
  const hostStatuses = await evaluate(`[...document.querySelectorAll('.studio-host')].map(h => h.querySelector('h3').textContent + ': ' + [...h.querySelectorAll('.studio-status')].map(s => s.textContent).join(', '))`);
  check('Check the Addresses on both hosts after the moves: all there', hostStatuses.every(line => !/Missing|Different|Not read/.test(line)), hostStatuses.join(' / '));
  const layoutText = await evaluate(`[...document.querySelectorAll('.studio-host .studio-facts dd')].map(d => d.textContent).join(' | ')`);
  check('the File hosts page shows each layout and that the files agree', layoutText.includes('A folder for each artist') && layoutText.includes('The files on the host agree.'), layoutText);
  await shot('7-file-hosts');

  // ---------- 8. the page talked only to local hosts ----------
  const outsideHosts = [...contacted].filter(origin => origin !== 'null' && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin));
  check('the page contacted only local hosts', outsideHosts.length === 0, outsideHosts.join(', '));
  console.log(`/api requests answered by the stub: ${stubbed.length ? stubbed.join(', ') : 'none'}`);
} catch (error) {
  check('the run finished', false, error.message);
  try { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(SHOTS, 'failure.png'), Buffer.from(data, 'base64')); } catch { /* no page */ }
} finally {
  await cleanup();
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
