#!/usr/bin/env node
// Browser test of "Upload to my own storage" (docs/claude/bucket-upload.md),
// against a LOCAL S3 server and the Vite dev server. Raw CDP, headless muted
// Chrome, desktop width. Every /api request is answered here (503), so nothing
// reaches production (the dev server proxies /api to musicsideproject.com).
//
// 1. Start the local S3 server and set it up (tools/local-s3.mjs has the docker line):
//      S3_KEY_ID=… S3_SECRET=… node tools/local-s3.mjs setup
// 2. ./node_modules/.bin/vite --host 127.0.0.1 --port 4062 --strictPort
// 3. S3_KEY_ID=… S3_SECRET=… node tools/e2e-bucket-upload.mjs
// Run step 1 again before each run: the test expects an empty bucket.
//
// It makes its own fixtures with ffmpeg (three short MP3s whose names test the
// natural order, a 1400×1400 cover, a .DS_Store and a notes.txt) and writes
// screenshots to $E2E_DIR/shots. The keys are the throwaway ones of the local
// container; the test checks that they never reach MSP's origin.
import { spawn, execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const S = process.env.E2E_DIR || `${process.env.TMPDIR || '/tmp'}/msp-bucket-e2e`;
const APP = process.env.APP_URL || 'http://127.0.0.1:4062';
const S3 = process.env.S3_ENDPOINT || 'http://127.0.0.1:4061';
const BUCKET = process.env.S3_BUCKET || 'msp-test';
const KEY_ID = process.env.S3_KEY_ID;
const SECRET = process.env.S3_SECRET;
if (!KEY_ID || !SECRET) {
  console.error('e2e-bucket-upload: set S3_KEY_ID and S3_SECRET to the keys of the local S3 container.');
  process.exit(2);
}
for (const url of [APP, S3]) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
    console.error(`e2e-bucket-upload: ${url} is not a local address; this test runs only against local servers.`);
    process.exit(2);
  }
}
const PASS = 'correct horse battery staple';
const FOLDER = `${S}/fixtures/Test Album`;
const SHOTS = `${S}/shots`;
mkdirSync(SHOTS, { recursive: true });
if (!existsSync(`${FOLDER}/10 Tenth Song.mp3`)) {
  mkdirSync(FOLDER, { recursive: true });
  for (const [name, freq, secs] of [['01 First Song', 440, 3], ['02 Second Song', 550, 4], ['10 Tenth Song', 660, 5]]) {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}`, '-ac', '1', '-b:a', '64k', `${FOLDER}/${name}.mp3`]);
  }
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=purple:s=1400x1400', '-frames:v', '1', `${FOLDER}/cover.png`]);
  writeFileSync(`${FOLDER}/.DS_Store`, 'junk');
  writeFileSync(`${FOLDER}/notes.txt`, 'liner notes');
}
const FIRST_SIZE = readFileSync(`${FOLDER}/01 First Song.mp3`).length;
const profile = `${process.env.TMPDIR || '/tmp'}/chrome-${process.env.CLAUDE_CODE_SESSION_ID || process.pid}-bucket-e2e`;
const PORT = 9333;

/** A signed PUT from outside MSP ("another tool"), with the local container's keys, in this process. */
async function putFromElsewhere(key, body) {
  const amz = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amz.slice(0, 8);
  const hash = createHash('sha256').update(body).digest('hex');
  const host = new URL(S3).host;
  const canonical = ['PUT', `/${BUCKET}/${key}`, '', `host:${host}\nx-amz-content-sha256:${hash}\nx-amz-date:${amz}\n`, 'host;x-amz-content-sha256;x-amz-date', hash].join('\n');
  const scope = `${date}/auto/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amz, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const signingKey = ['auto', 's3', 'aws4_request'].reduce((k, part) => createHmac('sha256', k).update(part).digest(), createHmac('sha256', `AWS4${SECRET}`).update(date).digest());
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex');
  const response = await fetch(`${S3}/${BUCKET}/${key}`, {
    method: 'PUT',
    body,
    headers: { 'x-amz-date': amz, 'x-amz-content-sha256': hash, authorization: `AWS4-HMAC-SHA256 Credential=${KEY_ID}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}` },
  });
  if (!response.ok) throw new Error(`put from elsewhere: ${response.status}`);
}

const results = [];
const ok = (name, cond, detail = '') => { results.push({ name, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

// The same lookup as tools/review-screens.mjs: the Mac app, else a Linux binary.
const CHROME = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync));
if (!CHROME || !existsSync(CHROME)) { console.error('e2e-bucket-upload: no Chrome found: set CHROME=<path>.'); process.exit(2); }
const chrome = spawn(CHROME, [
  '--headless=new', '--mute-audio', '--disable-features=MacAppCodeSignClone', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank',
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; let msgId = 0; const pending = new Map(); const listeners = [];
const requests = []; const apiCalls = []; const consoleErrors = [];
let failArtistPut = false; // set by failNextArtistWrite() in the artist feed block
// confirm() answers: true by default; a check sets false to see that a refusal keeps the window.
const dialogs = []; let dialogAccept = true;

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
      ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
        for (const l of listeners) l(m);
      };
      return;
    } catch { await sleep(200); }
  }
  throw new Error('no chrome');
}
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++msgId;
  pending.set(id, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
async function evaluate(body) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`evaluate: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(body, label, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await evaluate(body); if (last) return last; } catch (e) { last = e.message; }
    await sleep(150);
  }
  throw new Error(`timeout: ${label} (${last})`);
}
async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, 'base64'));
}

// Page-side helpers, injected on each load.
const HELPERS = `
window.__t = {
  section() { return [...document.querySelectorAll('.section')].find(s => s.querySelector('h2')?.textContent.includes('Upload to my own storage')); },
  setVal(el, v) { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); },
  button(text, root = document) { return [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text); },
  // The "My storage" window (connect, unlock, lock, forget); null when closed.
  modal() { return document.querySelector('.storage-modal'); },
  // Where a connect or unlock message shows: the window when open, else the section.
  box() { return this.modal() || this.section(); },
  text() { return (this.section()?.innerText || '') + '\\n' + (this.modal()?.innerText || ''); },
  // Open the window from the album section, whatever state the key is in.
  openStorage() {
    const b = ['Connect my storage', 'Unlock my storage', 'Storage settings'].map(t => this.button(t, this.section())).find(Boolean);
    if (!b) throw new Error('no storage button in the section');
    b.click(); return b.textContent.trim();
  },
  // Connect step 1: the host cards. pickHost clicks one, as a person does.
  hostCards() { return [...(this.modal()?.querySelectorAll('.bucket-host-card') || [])]; },
  pickHost(id) {
    const c = this.hostCards().find(b => b.dataset.provider === id);
    if (!c) throw new Error('no host card ' + id);
    c.click(); return true;
  },
  // The connect form is on screen (step 2), not only in the page.
  formShown() { const f = this.modal()?.querySelector('.bucket-connect-fields'); return !!f && !f.hidden; },
  remember(on) {
    const box = [...this.box().querySelectorAll('.bucket-check')].find(l => l.textContent.includes('Remember this key')).querySelector('input');
    if (box.checked !== on) box.click();
    return true;
  },
};`;

// The "My storage" window stays open after a connect or an unlock: press Done, as a person does.
async function closeWindow() {
  await evaluate(`__t.button('Done', __t.modal()).click(); return true;`);
  await waitFor(`return !__t.modal()`, 'window closed with Done');
}

async function load() {
  await evaluate(`window.__old = true; return true;`).catch(() => {});
  await send('Page.navigate', { url: APP });
  await waitFor(`return !window.__old && document.readyState === 'complete' && !!document.querySelector('.editor-panel')`, 'editor');
  await evaluate(HELPERS);
}

async function main() {
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Fetch.enable', { patterns: [{ urlPattern: `${APP}/api/*` }] });
  listeners.push(m => {
    if (m.method === 'Network.requestWillBeSent') requests.push({ url: m.params.request.url, method: m.params.request.method, headers: m.params.request.headers, postData: m.params.request.postData || '' });
    if (m.method === 'Network.requestWillBeSentExtraInfo') requests.push({ url: '(extra)', method: '', headers: m.params.headers, postData: '' });
    if (m.method === 'Fetch.requestPaused' && m.params.request.url.startsWith(S3)) {
      // Only publisher.xml is paused here (see failNextArtistWrite): fail its PUT once, pass the rest.
      if (m.params.request.method === 'PUT' && failArtistPut) {
        failArtistPut = false;
        send('Fetch.failRequest', { requestId: m.params.requestId, errorReason: 'ConnectionReset' });
      } else send('Fetch.continueRequest', { requestId: m.params.requestId });
      return;
    }
    if (m.method === 'Fetch.requestPaused') {
      apiCalls.push(`${m.params.request.method} ${m.params.request.url}`);
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 503, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from('{"error":"blocked in test"}').toString('base64') });
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: dialogAccept }); }
  });

  // ── Fresh profile: skip the welcome modal, turn beta on, before any app script runs ──
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (location.origin === '${APP}') { localStorage.setItem('msp2-welcome-seen', '1'); localStorage.setItem('msp-show-beta', 'true'); } } catch {}` });
  await load();
  ok('the storage section shows with beta on', await waitFor(`return !!__t.section()`, 'section'));

  // Album info for the Save gate.
  await evaluate(`
    __t.setVal(document.querySelector('input[placeholder="Enter artist or band name"]'), 'Test Artist');
    __t.setVal(document.querySelector('input[placeholder="Enter album title"]'), 'My Test Album');
    __t.setVal(document.querySelector('textarea[placeholder^="Describe your album"]'), 'An album for the R2 upload test.');
    __t.setVal(document.querySelector('input[placeholder="Recipient name"]'), 'Test Artist');
    __t.setVal(document.querySelector('input[placeholder="LN address or node pubkey"]'), '03' + 'ab'.repeat(32));
    return true;`);
  await sleep(300);
  await evaluate(`const s = document.querySelector('input[placeholder="0"]'); __t.setVal(s, '90'); return true;`);

  // ── The connection lives in the "My storage" window, not in the album form ──
  ok('the album section shows no connect form, only a "Connect my storage" button', await waitFor(`return !!__t.button('Connect my storage', __t.section()) && !document.getElementById('bucket-s3-url')`, 'connect button'));
  await evaluate(`document.querySelector('button[aria-label="Menu"]').click(); return true;`);
  const menuItem = await waitFor(`return [...document.querySelectorAll('.dropdown-item')].find(b => b.textContent.trim() === '☁️ My storage') ? true : false`, 'menu item').catch(() => false);
  ok('the hamburger menu has "My storage" with beta on', menuItem);
  await evaluate(`[...document.querySelectorAll('.dropdown-item')].find(b => b.textContent.trim() === '☁️ My storage').click(); return true;`);
  ok('"My storage" in the menu opens the window with the host cards first, and no form yet', await waitFor(`return __t.hostCards().length > 0 && !__t.formShown()`, 'window from menu'));
  await evaluate(`__t.button('Close', __t.modal()).click(); return true;`);
  await waitFor(`return !__t.modal()`, 'window closed');
  await evaluate(`__t.openStorage(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'host cards');
  const cards = await evaluate(`return __t.hostCards().map(c => ({ id: c.dataset.provider, name: c.querySelector('.bucket-host-name').textContent, type: c.type }))`);
  ok('step 1 lists every host as a card: R2 first and marked "Suggested: free to start", Other last',
    cards.length === 11 && cards[0].id === 'r2' && /Cloudflare R2Suggested: free to start/.test(cards[0].name) && cards[cards.length - 1].name === 'Other S3-compatible storage' && cards.filter(c => /Suggested/.test(c.name)).length === 1,
    JSON.stringify(cards.map(c => c.name)));
  ok('each card is a type="button" (a card never submits the form)', cards.every(c => c.type === 'button'));
  ok('a card shows the price and the limit to know (Vultr: a key reaches every bucket)', await evaluate(`const v = __t.hostCards().find(c => c.dataset.provider === 'vultr').textContent; return v.includes('$18 a month') && v.includes('every bucket of the subscription')`));
  await shot('00-hosts');
  await evaluate(`__t.pickHost('r2'); return true;`);
  await waitFor(`return __t.formShown()`, 'connect form');
  ok('a pick shows the form for that host, with its name, "Change host" and the focus on the host line', await evaluate(`
    const t = __t.modal().querySelector('.bucket-host-picked-title');
    return __t.hostCards().length === 0 && /Your host: Cloudflare R2/.test(t.textContent) && document.activeElement === t && !!__t.button('Change host', __t.modal())`));
  ok('connect form is shown, with the new-computer note absent for a blank album', await evaluate(`return __t.formShown() && !__t.text().includes('this browser has no key')`));
  const parts = await evaluate(`return [...__t.modal().querySelectorAll('.bucket-part > legend')].map(l => l.textContent.trim())`);
  ok('the form has three numbered parts: addresses, key, keep the key', JSON.stringify(parts) === JSON.stringify(["1. Your bucket's addresses", '2. Your key', '3. Keep the key in this browser?']), JSON.stringify(parts));
  ok('"Remember this key" starts off, with no passphrase field', await evaluate(`return !document.getElementById('bucket-passphrase') && ![...__t.modal().querySelectorAll('.bucket-check input')].some(i => i.checked)`));
  ok('the secret field is a password field and is not in React state as an attribute', await evaluate(`const s = document.getElementById('bucket-secret'); return s.type === 'password' && !s.hasAttribute('value');`));
  await shot('01-connect');

  // ── A close never drops typed values without a question (Cloudflare shows a secret once) ──
  await evaluate(`document.getElementById('bucket-key-id').value = 'typed-key-id'; document.getElementById('bucket-key-id').dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  dialogAccept = false;
  let asked = dialogs.length;
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;`);
  await sleep(300);
  ok('Escape with typed values asks first, and "Cancel" keeps the window and the values', dialogs.length === asked + 1 && await evaluate(`return !!__t.modal() && document.getElementById('bucket-key-id').value === 'typed-key-id'`), dialogs.slice(asked).join(' | '));
  asked = dialogs.length;
  await evaluate(`document.querySelector('.modal-overlay').click(); return true;`);
  await sleep(300);
  ok('a click outside the window with typed values asks first, and "Cancel" keeps them', dialogs.length === asked + 1 && await evaluate(`return !!__t.modal() && document.getElementById('bucket-key-id').value === 'typed-key-id'`));
  dialogAccept = true;

  // ── "Change host" goes back to the cards and keeps what was typed (a secret shows once) ──
  await evaluate(`__t.button('Change host', __t.modal()).click(); return true;`);
  await waitFor(`return __t.hostCards().length > 0 && !__t.formShown()`, 'cards again');
  ok('"Change host" shows the cards again, with the focus on the host that was picked', await evaluate(`return document.activeElement?.dataset?.provider === 'r2'`));
  await evaluate(`__t.pickHost('aws'); return true;`);
  await waitFor(`return __t.formShown()`, 'form for aws');
  ok('another host keeps the pasted Access Key ID and shows that host\'s form', await evaluate(`return document.getElementById('bucket-key-id').value === 'typed-key-id' && /Your host: Amazon S3/.test(__t.modal().querySelector('.bucket-host-picked-title').textContent)`));
  ok('the kept key gets a note that it was pasted for Cloudflare R2', await evaluate(`const n = [...__t.modal().querySelectorAll('.bucket-warning')].find(m => m.textContent.includes('still hold the key you pasted for Cloudflare R2')); return !!n && n.textContent.includes('the key from Amazon S3')`));
  await evaluate(`__t.button('Change host', __t.modal()).click(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'cards for r2');
  await evaluate(`__t.pickHost('r2'); return true;`);
  await waitFor(`return __t.formShown()`, 'form for r2 again');
  ok('back at the host of the key, the note is gone', await evaluate(`return ![...__t.modal().querySelectorAll('.bucket-warning')].some(m => m.textContent.includes('still hold the key'))`));
  // A paste of the new host's key ties the key to that host: no note there, a note back at R2.
  const noteText = `([...__t.modal().querySelectorAll('.bucket-warning')].find(m => m.textContent.includes('still hold the key'))?.textContent || '')`;
  const keyNote = `return ${noteText}`;
  const setKeyId = v => evaluate(`const k = document.getElementById('bucket-key-id'); k.value = '${v}'; k.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await evaluate(`__t.button('Change host', __t.modal()).click(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'cards for aws again');
  await evaluate(`__t.pickHost('aws'); return true;`);
  await waitFor(`return __t.formShown()`, 'form for aws again');
  await setKeyId('typed-key-id-aws');
  ok('a paste of a new key at the new host removes the note', await waitFor(`return ${noteText} === ''`, 'note gone after paste').catch(() => false));
  await evaluate(`__t.button('Change host', __t.modal()).click(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'cards for r2 after the paste');
  await evaluate(`__t.pickHost('r2'); return true;`);
  await waitFor(`return __t.formShown()`, 'form for r2 after the paste');
  ok('back at R2, the note names Amazon S3, the host of the last paste', /pasted for Amazon S3/.test(await evaluate(keyNote)));
  await setKeyId('typed-key-id');
  ok('an edit of the key at R2 removes the note again', await evaluate(keyNote) === '');

  // ── Wrong key first: the check names the write step ──
  await evaluate(`
    __t.setVal(document.getElementById('bucket-s3-url'), '${S3}/${BUCKET}');
    __t.setVal(document.getElementById('bucket-public-url'), '${S3}/${BUCKET}');
    __t.remember(true); return true;`);
  await waitFor(`return !!document.getElementById('bucket-passphrase')`, 'passphrase fields');
  await evaluate(`
    document.getElementById('bucket-key-id').value = '${KEY_ID}';
    document.getElementById('bucket-secret').value = 'wrong-secret-value';
    document.getElementById('bucket-passphrase').value = '${PASS}';
    document.getElementById('bucket-passphrase-2').value = '${PASS}';
    __t.button('Test and connect').click(); return true;`);
  const wrongKey = await waitFor(`const e = __t.box().querySelector('.bucket-error'); return e && e.textContent`, 'wrong key error');
  ok('a wrong secret is refused at the write step', /refused the key/.test(wrongKey), wrongKey);
  ok('the form keeps the key ID after a failure (uncontrolled input)', await evaluate(`return document.getElementById('bucket-key-id').value === '${KEY_ID}'`));

  // ── A public address of the wrong bucket path ──
  await evaluate(`
    __t.setVal(document.getElementById('bucket-public-url'), '${S3}/other-bucket');
    document.getElementById('bucket-secret').value = '${SECRET}';
    __t.button('Test and connect').click(); return true;`);
  const wrongPublic = await waitFor(`const e = __t.box().querySelector('.bucket-error'); return e && e.textContent.includes('public address') && e.textContent`, 'public error');
  ok('a public address that does not serve the bucket is refused at the read step', /public address/.test(wrongPublic), wrongPublic);

  // ── The right values ──
  await evaluate(`
    __t.setVal(document.getElementById('bucket-public-url'), '${S3}/${BUCKET}');
    document.getElementById('bucket-secret').value = '${SECRET}';
    __t.button('Test and connect').click(); return true;`);
  await waitFor(`return __t.text().includes('Connected to the bucket')`, 'connected', 20000);
  ok('connects after the write and read check', true);
  ok('after a connection the window stays open and shows the bucket, Lock, Forget and Done', await evaluate(`const m = __t.modal(); return !!m && m.textContent.includes('Connected to the bucket') && !!__t.button('Lock', m) && !!__t.button('Forget this key', m) && !!__t.button('Done', m)`));
  await closeWindow();
  ok('the form fields were cleared', await evaluate(`return !document.getElementById('bucket-secret')`));

  const idb = await evaluate(`
    const db = await new Promise((res, rej) => { const r = indexedDB.open('msp-bucket-keys'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rec = await new Promise(res => { const r = db.transaction('keys').objectStore('keys').get('default'); r.onsuccess = () => res(r.result); });
    db.close(); return JSON.stringify(rec);`);
  ok('the connection check found that this server honours If-None-Match and If-Match', JSON.parse(idb).target.conditionalWrites === true && JSON.parse(idb).target.provider === 'r2', JSON.stringify(JSON.parse(idb).target));
  ok('IndexedDB holds the key sealed (no key ID, no secret in clear)', idb && !idb.includes(SECRET) && !idb.includes(KEY_ID) && idb.includes('PBKDF2-SHA256'), `${idb.length} chars`);
  const ls = await evaluate(`return JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])))`);
  ok('localStorage holds neither the key ID nor the secret', !ls.includes(SECRET) && !ls.includes(KEY_ID));

  ok('the folder name comes from the album title', await evaluate(`return document.getElementById('bucket-slug').value === 'my-test-album'`));
  await evaluate(`__t.section().scrollIntoView(); return true;`);
  await shot('02-connected');

  // ── Folder pick through the webkitdirectory input ──
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file][webkitdirectory]' });
  let folderPicked = false;
  try {
    await send('DOM.setFileInputFiles', { nodeId, files: [FOLDER] });
    folderPicked = await waitFor(`return document.querySelectorAll('.bucket-table tbody tr').length >= 3`, 'rows from folder', 5000).catch(() => false);
  } catch (e) { console.log('folder input:', e.message); }
  if (!folderPicked) {
    // Fallback: a real OS-style drag of the folder onto the drop zone.
    const box = await evaluate(`const r = document.querySelector('.bucket-drop').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
    const data = { items: [], files: [FOLDER], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, x: box.x, y: box.y, data });
  }
  await waitFor(`return document.querySelectorAll('.bucket-table tbody tr').length >= 3`, 'rows', 10000);
  const rows = await evaluate(`return [...document.querySelectorAll('.bucket-table tbody tr')].map(tr => ({ file: tr.querySelector('.bucket-file-name').firstChild.textContent, goes: tr.querySelector('select').selectedOptions[0].textContent }))`);
  console.log(JSON.stringify(rows));
  ok(`the folder is read (${folderPicked ? 'folder input' : 'drag and drop'})`, rows.length === 5, rows.map(r => r.file).join(' | '));
  ok('songs are in natural name order: 01, 02, 10', rows.slice(0, 3).map(r => r.file.split('/').pop()).join(',') === '01 First Song.mp3,02 Second Song.mp3,10 Tenth Song.mp3');
  ok('song 1 goes to track 1, the others become new tracks', rows[0].goes.startsWith('Track 1') && rows[1].goes === 'A new track' && rows[2].goes === 'A new track');
  ok('cover.png is the album art; notes.txt is not used; .DS_Store is left out', rows.find(r => r.file.endsWith('cover.png'))?.goes === 'Album art' && rows.find(r => r.file.endsWith('notes.txt'))?.goes.startsWith('Not used') && !rows.some(r => r.file.includes('.DS_Store')));
  await waitFor(`return [...document.querySelectorAll('.bucket-table tbody tr td:nth-child(3)')].slice(0, 3).every(td => /^00:00:0\\d$/.test(td.textContent))`, 'lengths');
  const lengths = await evaluate(`return [...document.querySelectorAll('.bucket-table tbody tr td:nth-child(3)')].map(td => td.textContent)`);
  ok('lengths read from the local files', lengths.slice(0, 3).join(',') === '00:00:03,00:00:04,00:00:05' && lengths[3] === '1400×1400', lengths.join(','));
  await shot('03-files');

  // ── Upload ──
  await evaluate(`__t.button('Upload 4 files').click(); return true;`);
  const done = await waitFor(`const m = __t.section().querySelector('.bucket-success'); return m && m.textContent`, 'upload done', 30000);
  ok('upload finishes', /4 uploaded/.test(done), done);
  const tracks = await evaluate(`
    const s = JSON.parse(localStorage.getItem('msp2-album-data') || 'null'); return s && s.tracks ? s.tracks.map(t => ({ title: t.title, url: t.enclosureUrl, len: t.enclosureLength, type: t.enclosureType, dur: t.duration })) : null;`).catch(() => null);
  console.log('stored tracks', JSON.stringify(tracks));
  await shot('04-uploaded');

  // Read the editor's own fields for the truth.
  const fields = await evaluate(`
    const urls = [...document.querySelectorAll('input[placeholder="https://example.com/track.mp3"]')].map(i => i.value);
    const titles = [...document.querySelectorAll('input[placeholder="Enter track title"]')].map(i => i.value);
    const art = document.querySelector('input[placeholder="https://example.com/album-art.jpg"]')?.value;
    return { urls, titles, art };`);
  console.log(JSON.stringify(fields));
  ok('three tracks with bucket URLs under the album folder, content-coded names', fields.urls.length === 3 && fields.urls.every(u => u.startsWith(`${S3}/${BUCKET}/my-test-album/`) && /\/[a-z0-9-]+\.[0-9a-f]{8}\.mp3$/.test(u)), fields.urls.join(' '));
  ok('titles from file names (track 1 was empty)', fields.titles.join('|') === 'First Song|Second Song|Tenth Song', fields.titles.join('|'));
  ok('album art URL filled', /\/my-test-album\/cover\.[0-9a-f]{8}\.png$/.test(fields.art || ''), fields.art);

  // Check the bucket itself with curl (public read): content types, cache control, sizes.
  const headOf = url => execFileSync('curl', ['-sS', '-I', url], { encoding: 'utf8' });
  const h1 = headOf(fields.urls[0]);
  ok('MP3 in the bucket: 200, audio/mpeg, immutable cache, real size', /200/.test(h1) && /content-type: audio\/mpeg/i.test(h1) && /cache-control: public, max-age=31536000, immutable/i.test(h1) && new RegExp(`content-length: ${FIRST_SIZE}`, 'i').test(h1), h1.split('\n').filter(l => /content-type|cache-control|content-length/i.test(l)).join(' ; ').replace(/\r/g, ''));
  const hArt = headOf(fields.art);
  ok('cover in the bucket: image/png', /content-type: image\/png/i.test(hArt));

  // ── Publish the feed ──
  await evaluate(`__t.button('Publish the feed').click(); return true;`);
  const published = await waitFor(`const m = [...__t.section().querySelectorAll('.bucket-message')].find(m => m.textContent.includes('Published') || m.classList.contains('bucket-error')); return m && m.textContent`, 'published', 20000);
  console.log('publish says:', published);
  ok('feed published and the public address serves the new feed', /serves the new feed/.test(published) && /4 of 4 files answer/.test(published), published);
  const feedUrl = `${S3}/${BUCKET}/my-test-album.xml`;
  const hFeed = headOf(feedUrl);
  ok('feed in the bucket: application/rss+xml, max-age=60', /content-type: application\/rss\+xml; charset=utf-8/i.test(hFeed) && /cache-control: public, max-age=60/i.test(hFeed));
  const xml = execFileSync('curl', ['-sS', feedUrl], { encoding: 'utf8' });
  ok('feed carries its self link, the three enclosures with real sizes, and durations', xml.includes(`<atom:link href="${feedUrl}" rel="self"`) && (xml.match(/<enclosure /g) || []).length === 3 && xml.includes(`length="${FIRST_SIZE}"`) && xml.includes('<itunes:duration>00:00:05</itunes:duration>'));
  try { execFileSync('python3', ['-I', '-c', 'import sys, xml.dom.minidom; xml.dom.minidom.parseString(sys.stdin.buffer.read())'], { input: xml }); ok('feed is well-formed XML (python minidom)', true); } catch (e) { ok('feed is well-formed XML (python minidom)', false, String(e.stderr || e)); }
  const piText = await evaluate(`return __t.section().querySelector('.bucket-pi')?.innerText || ''`);
  ok('Podcast Index is refused for a local http address, with the reason', /needs an https address/.test(piText) && !/Send to Podcast Index/.test(piText), piText.replace(/\n+/g, ' / '));
  ok('folder name is now fixed', await evaluate(`return document.getElementById('bucket-slug').readOnly`));
  await shot('05-published');

  // ── Same files again: all skipped ──
  await send('DOM.getDocument', { depth: -1 });
  const again = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', { depth: -1 })).root.nodeId, selector: 'input[type=file]:not([webkitdirectory])' });
  await send('DOM.setFileInputFiles', { nodeId: again.nodeId, files: ['01 First Song.mp3', '02 Second Song.mp3', '10 Tenth Song.mp3', 'cover.png'].map(f => `${FOLDER}/${f}`) });
  await waitFor(`return !!__t.button('Upload 4 files')`, 'rows again');
  const goes2 = await evaluate(`return [...document.querySelectorAll('.bucket-table tbody tr select')].map(s => s.selectedOptions[0].textContent)`);
  ok('single files fill tracks 1 to 3 in order this time', goes2.slice(0, 3).every((g, i) => g.startsWith(`Track ${i + 1}`)), goes2.join(' | '));
  ok('the table says the tracks have a file already', /a file already/.test(await evaluate(`return __t.text()`)));
  await evaluate(`__t.button('Upload 4 files').click(); return true;`);
  const done2 = await waitFor(`const m = __t.section().querySelector('.bucket-success'); return m && m.textContent.includes('already') && m.textContent`, 'skip done', 30000);
  ok('unchanged files are not sent again', /0 uploaded, 4 already in the bucket/.test(done2), done2);

  // ── Publish again from this browser: If-Match path ──
  await evaluate(`__t.button('Publish the changes').click(); return true;`);
  const re = await waitFor(`const m = [...__t.section().querySelectorAll('.bucket-message')].find(m => m.textContent.includes('Published')); return m && m.textContent`, 'republished', 20000);
  ok('a second publish replaces MSP\'s own last write with no question', /serves the new feed/.test(re));

  // ── Someone else changed the feed: MSP asks ──
  const changed = xml.replace('<title>My Test Album</title>', '<title>Changed elsewhere</title>');
  await putFromElsewhere('my-test-album.xml', changed);
  await evaluate(`__t.button('Publish the changes').click(); return true;`);
  const conflictText = await waitFor(`const m = [...__t.section().querySelectorAll('.bucket-warning')].find(m => m.textContent.includes('this browser did not write')); return m && m.textContent`, 'conflict', 20000);
  ok('a feed changed by another tool stops the publish and asks', /Replace it with the feed on this page/.test(conflictText));
  await shot('06-conflict');
  await evaluate(`__t.button('Replace it').click(); return true;`);
  await waitFor(`const m = [...__t.section().querySelectorAll('.bucket-message')].find(m => m.textContent.includes('serves the new feed')); return !!m`, 'replaced', 20000);
  const xml2 = execFileSync('curl', ['-sS', feedUrl], { encoding: 'utf8' });
  ok('after "Replace it" the bucket holds MSP\'s feed again', xml2.includes('<title>My Test Album</title>') && !xml2.includes('Changed elsewhere'));

  // ── Lock, wrong passphrase, unlock ──
  await evaluate(`__t.openStorage(); return true;`);
  await waitFor(`return !!__t.modal() && !!__t.button('Lock', __t.modal())`, 'storage settings');
  await evaluate(`__t.button('Lock', __t.modal()).click(); return true;`);
  await waitFor(`return !!document.getElementById('bucket-unlock')`, 'unlock form');
  await evaluate(`document.getElementById('bucket-unlock').value = 'not my passphrase'; __t.button('Unlock').click(); return true;`);
  const badPass = await waitFor(`const e = __t.box().querySelector('.bucket-error'); return e && e.textContent`, 'bad pass', 20000);
  ok('a wrong passphrase does not open the key', /does not open/.test(badPass));
  await shot('07-unlock');
  await evaluate(`document.getElementById('bucket-unlock').value = '${PASS}'; __t.button('Unlock').click(); return true;`);
  await waitFor(`return __t.text().includes('Connected to the bucket')`, 'unlocked', 20000);
  ok('the right passphrase opens the key, and the window shows the connection with Done', await evaluate(`return !!__t.modal() && __t.modal().textContent.includes('Connected to the bucket') && !!__t.button('Done', __t.modal())`));
  await closeWindow();

  // ── Reload: the key is locked again, the placement is remembered ──
  await load();
  await waitFor(`return !!__t.button('Unlock my storage', __t.section())`, 'unlock button after reload');
  await evaluate(`__t.openStorage(); return true;`);
  await waitFor(`return !!document.getElementById('bucket-unlock')`, 'unlock after reload');
  ok('after a reload the key is locked (memory only)', true);
  await evaluate(`document.getElementById('bucket-unlock').value = '${PASS}'; __t.button('Unlock').click(); return true;`);
  await waitFor(`return __t.text().includes('Connected to the bucket')`, 'unlocked 2', 20000);
  await closeWindow();
  ok('after a reload the feed address and the folder stay fixed', await evaluate(`return document.getElementById('bucket-slug').value === 'my-test-album' && document.getElementById('bucket-slug').readOnly && !!__t.button('Publish the changes')`));

  // ── Another album with the same title: the folder is taken ──
  await evaluate(`localStorage.removeItem('msp-bucket-placements'); return true;`);
  // A different GUID in the feed state makes it "another album".
  await evaluate(`
    const guidInput = [...document.querySelectorAll('input')].find(i => /^[0-9a-f-]{36}$/.test(i.value) && i.closest('.form-group')?.innerText.includes('Podcast GUID'));
    if (!guidInput) throw new Error('no guid input');
    window.__newGuid = crypto.randomUUID(); __t.setVal(guidInput, window.__newGuid); return window.__newGuid;`);
  const newGuid = await evaluate(`return window.__newGuid`);
  await waitFor(`return (localStorage.getItem('msp2-album-data') || '').includes('${newGuid}')`, 'new guid saved', 10000);
  await load();
  ok('the new GUID survived the reload', await evaluate(`return [...document.querySelectorAll('input')].some(i => i.value === '${newGuid}')`));
  await waitFor(`return !!__t.button('Unlock my storage', __t.section())`, 'unlock button after guid change');
  await evaluate(`__t.openStorage(); return true;`);
  await waitFor(`return !!document.getElementById('bucket-unlock')`, 'unlock after guid change');
  await evaluate(`document.getElementById('bucket-unlock').value = '${PASS}'; __t.button('Unlock').click(); return true;`);
  await waitFor(`return __t.text().includes('Connected to the bucket')`, 'unlocked 3', 20000);
  await closeWindow();
  const slugState = await evaluate(`return { v: document.getElementById('bucket-slug').value, ro: document.getElementById('bucket-slug').readOnly }`);
  ok('with a new GUID and no record, the folder is editable again', slugState.v === 'my-test-album' && !slugState.ro, JSON.stringify(slugState));
  const n3 = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', { depth: -1 })).root.nodeId, selector: 'input[type=file]:not([webkitdirectory])' });
  await send('DOM.setFileInputFiles', { nodeId: n3.nodeId, files: [`${FOLDER}/01 First Song.mp3`] });
  await waitFor(`return !!__t.button('Upload 1 file')`, 'one row');
  await evaluate(`__t.button('Upload 1 file').click(); return true;`);
  const taken = await waitFor(`const e = __t.section().querySelector('.bucket-error, .bucket-success'); return e && e.textContent`, 'taken', 20000);
  ok('an upload into a folder whose feed belongs to another album stops before any file is sent', /Another feed is already at my-test-album\.xml/.test(taken), taken);
  await shot('08-taken');

  // ── Forget from the menu's window while the key is locked, then the new-computer note ──
  // The section has its own window; a forget in the menu's window changes no session, and the
  // section must still read the key again.
  await evaluate(`document.querySelector('button[aria-label="Menu"]').click(); return true;`);
  await waitFor(`return !![...document.querySelectorAll('.dropdown-item')].find(b => b.textContent.trim() === '☁️ My storage')`, 'menu item again');
  await evaluate(`[...document.querySelectorAll('.dropdown-item')].find(b => b.textContent.trim() === '☁️ My storage').click(); return true;`);
  await waitFor(`return !!__t.modal() && !!__t.button('Lock', __t.modal())`, 'menu window, connected');
  await evaluate(`__t.button('Lock', __t.modal()).click(); return true;`);
  await waitFor(`return !!document.getElementById('bucket-unlock')`, 'locked in the menu window');
  ok('while the menu window locks the key, the section says it is locked', await waitFor(`return !!__t.button('Unlock my storage', __t.section())`, 'section locked').catch(() => false));
  await evaluate(`__t.button('Forget this key', __t.modal()).click(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'connect after forget');
  ok('after Forget, the host cards are back and the stored key is gone', await evaluate(`
    const db = await new Promise((res) => { const r = indexedDB.open('msp-bucket-keys'); r.onsuccess = () => res(r.result); });
    const rec = await new Promise(res => { const r = db.transaction('keys').objectStore('keys').get('default'); r.onsuccess = () => res(r.result); });
    db.close(); return rec === undefined;`));
  await evaluate(`
    const art = document.querySelector('input[placeholder="https://example.com/album-art.jpg"]');
    __t.setVal(art, 'https://pub-0123456789abcdef.r2.dev/my-test-album/cover.png'); return true;`);
  const note = await waitFor(`return __t.text().includes('this browser has no key for it')`, 'new computer note').catch(() => false);
  ok('an album with r2.dev files and no key shows the new-computer note', !!note);
  await shot('09-new-computer');
  await evaluate(`__t.button('Close', __t.modal()).click(); return true;`);
  ok('after a forget of a locked key in the menu window, the section offers "Connect my storage"', await waitFor(`return !__t.modal() && !!__t.button('Connect my storage', __t.section())`, 'section after forget').catch(() => false));
  await evaluate(`__t.openStorage(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'host cards for Other');

  // ── Other S3-compatible storage: region field, public-read ACL, key for this page only ──
  await evaluate(`__t.pickHost('custom'); return true;`);
  await waitFor(`return !!document.getElementById('bucket-region')`, 'region field');
  ok('Other S3-compatible storage asks for the region and shows the AWS CLI steps', await evaluate(`return /aws s3api put-bucket-cors/.test(__t.box().querySelector('.bucket-details').textContent)`));
  await evaluate(`
    __t.setVal(document.getElementById('bucket-s3-url'), '${S3}/${BUCKET}');
    __t.setVal(document.getElementById('bucket-region'), 'auto');
    __t.setVal(document.getElementById('bucket-public-url'), '${S3}/${BUCKET}');
    [...__t.box().querySelectorAll('.bucket-check')].find(l => l.textContent.includes('public-read ACL')).querySelector('input').click();
    __t.remember(false);
    return true;`);
  await sleep(200);
  await evaluate(`
    document.getElementById('bucket-key-id').value = '${KEY_ID}';
    document.getElementById('bucket-secret').value = '${SECRET}';
    __t.button('Test and connect').click(); return true;`);
  await waitFor(`return __t.text().includes('Connected to the bucket')`, 'custom connected', 20000);
  await closeWindow();
  ok('connects as Other S3-compatible storage, with the key kept for this page only', /on Other S3-compatible storage/.test(await evaluate(`return __t.text()`)) && /not saved/.test(await evaluate(`return __t.text()`)));
  await evaluate(`__t.setVal(document.getElementById('bucket-slug'), 'acl-album'); return true;`);
  const n4 = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument', { depth: -1 })).root.nodeId, selector: 'input[type=file]:not([webkitdirectory])' });
  await send('DOM.setFileInputFiles', { nodeId: n4.nodeId, files: [`${FOLDER}/02 Second Song.mp3`] });
  await waitFor(`return !!__t.button('Upload 1 file')`, 'acl row');
  const before = requests.length;
  await evaluate(`__t.button('Upload 1 file').click(); return true;`);
  const aclDone = await waitFor(`const m = __t.section().querySelector('.bucket-success, .bucket-error'); return m && m.textContent`, 'acl upload', 20000);
  console.log('PUTs:', requests.slice(before).filter(r => r.method === 'PUT').map(r => r.url + ' acl=' + (r.headers['x-amz-acl'] || '-')).join(' | '));
  const aclPuts = requests.slice(before).filter(r => r.method === 'PUT' && r.url.startsWith(`${S3}/${BUCKET}/acl-album/`));
  ok('every upload to an ACL host carries a signed x-amz-acl: public-read', /1 uploaded/.test(aclDone) && aclPuts.length > 0 && aclPuts.every(r => (r.headers['x-amz-acl'] || r.headers['X-Amz-Acl']) === 'public-read' && /x-amz-acl/.test(r.headers.authorization || r.headers.Authorization || '')), `${aclDone} / ${aclPuts.length} PUT`);
  await load();
  await waitFor(`return !!__t.section()`, 'section after reload');
  ok('a key kept for this page only is gone after a reload', await waitFor(`return !!__t.button('Connect my storage', __t.section())`, 'connect button after reload'));

  // ── Connect, Lock and Close in one window: the typed values are gone, so Close asks nothing ──
  await evaluate(`__t.openStorage(); return true;`);
  await waitFor(`return __t.hostCards().length > 0`, 'connect window for the lock check');
  await evaluate(`__t.pickHost('r2'); return true;`);
  await waitFor(`return __t.formShown()`, 'form for the lock check');
  await evaluate(`
    __t.setVal(document.getElementById('bucket-s3-url'), '${S3}/${BUCKET}');
    __t.setVal(document.getElementById('bucket-public-url'), '${S3}/${BUCKET}');
    document.getElementById('bucket-key-id').value = '${KEY_ID}';
    document.getElementById('bucket-key-id').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('bucket-secret').value = '${SECRET}';
    __t.remember(false);
    return true;`);
  await sleep(200);
  await evaluate(`__t.button('Test and connect').click(); return true;`);
  await waitFor(`return !!__t.modal() && !!__t.button('Lock', __t.modal())`, 'connected for the lock check', 20000);
  {
    const asked = dialogs.length;
    await evaluate(`__t.button('Lock', __t.modal()).click(); return true;`);
    await waitFor(`return __t.hostCards().length > 0`, 'host cards after Lock');
    await evaluate(`__t.button('Close', __t.modal()).click(); return true;`);
    await waitFor(`return !__t.modal()`, 'window closed after Lock');
    ok('after a connect and a Lock in the same window, Close asks nothing', dialogs.length === asked, dialogs.slice(asked).join(' | '));
  }

  // ── Artist feed: publisher.xml lists every album in the bucket, each album points back ──
  const failNextArtistWrite = async () => {
    failArtistPut = true;
    await send('Fetch.enable', { patterns: [{ urlPattern: `${APP}/api/*` }, { urlPattern: `${S3}/${BUCKET}/publisher.xml*` }] });
  };
  // The connect form is in the "My storage" window: open it from the section first.
  const connectMemoryOnly = async () => {
    await evaluate(`__t.openStorage(); return true;`);
    await waitFor(`return __t.hostCards().length > 0`, 'connect window');
    await evaluate(`__t.pickHost('r2'); return true;`);
    await waitFor(`return __t.formShown()`, 'connect form');
    await evaluate(`
      __t.setVal(document.getElementById('bucket-s3-url'), '${S3}/${BUCKET}');
      __t.setVal(document.getElementById('bucket-public-url'), '${S3}/${BUCKET}');
      document.getElementById('bucket-key-id').value = '${KEY_ID}';
      document.getElementById('bucket-secret').value = '${SECRET}';
      __t.remember(false);
      return true;`);
    await sleep(200);
    await evaluate(`__t.button('Test and connect').click(); return true;`);
    await waitFor(`return !!__t.modal() && !!__t.button('Done', __t.modal())`, 'connected in the window', 20000);
    await closeWindow();
  };
  const newAlbum = async (title) => {
    await evaluate(`[...document.querySelectorAll('.bottom-toolbar-btn')].find(b => b.textContent.includes('New')).click(); return true;`);
    await waitFor(`return !!__t.button('Start Blank')`, 'new feed choice');
    await evaluate(`__t.button('Start Blank').click(); return true;`);
    await waitFor(`return document.querySelector('input[placeholder="Enter album title"]').value === ''`, 'blank album');
    await evaluate(`
      __t.setVal(document.querySelector('input[placeholder="Enter artist or band name"]'), 'Test Artist');
      __t.setVal(document.querySelector('input[placeholder="Enter album title"]'), '${title}');
      __t.setVal(document.querySelector('textarea[placeholder^="Describe your album"]'), 'An album for the artist feed test.');
      __t.setVal(document.querySelector('input[placeholder="Recipient name"]'), 'Test Artist');
      __t.setVal(document.querySelector('input[placeholder="LN address or node pubkey"]'), '03' + 'ab'.repeat(32));
      return true;`);
    await sleep(300);
    await evaluate(`const s = document.querySelector('input[placeholder="0"]'); __t.setVal(s, '90'); return true;`);
    await sleep(300);
  };
  // A song and the cover: the album Save gate needs album art.
  const uploadSong = async (file) => {
    const doc = await send('DOM.getDocument', { depth: -1 });
    const input = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]:not([webkitdirectory])' });
    await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [`${FOLDER}/${file}`, `${FOLDER}/cover.png`] });
    await waitFor(`return !!__t.button('Upload 2 files')`, 'upload button', 20000);
    await evaluate(`__t.button('Upload 2 files').click(); return true;`);
    return waitFor(`const m = __t.section().querySelector('.bucket-success, .bucket-error'); return m && m.textContent`, 'upload song', 20000);
  };
  const publicText = async (key) => { const r = await fetch(`${S3}/${BUCKET}/${key}`, { cache: 'no-store' }); return r.ok ? r.text() : null; };

  await newAlbum('Artist Album One');
  await waitFor(`return !!__t.button('Connect my storage', __t.section())`, 'connect button for the artist feed');
  await connectMemoryOnly();
  await waitFor(`return document.getElementById('bucket-slug')?.value === 'artist-album-one'`, 'artist album one folder', 20000);
  ok('artist feed: the first album uploads its song and cover', /2 uploaded/.test(await uploadSong('01 First Song.mp3')));
  ok('artist feed: the switch is off while the bucket has no publisher.xml', await waitFor(`const box = document.querySelector('#bucket-artist-feed input[type=checkbox]'); return box && !box.checked && __t.text().includes('publisher.xml')`, 'artist switch'));
  await evaluate(`document.querySelector('#bucket-artist-feed input[type=checkbox]').click(); return true;`);
  await waitFor(`return !!document.getElementById('bucket-artist-about')`, 'artist fields');
  const artUrl = await evaluate(`return document.querySelector('input[placeholder="https://example.com/album-art.jpg"]').value`);
  ok('artist feed: the name and the image are the album\'s until the artist types other ones', await evaluate(`const n = document.getElementById('bucket-artist-name'), i = document.getElementById('bucket-artist-image'); return n.value === '' && n.placeholder === 'Test Artist' && i.value === '' && i.placeholder === '${artUrl}'`), artUrl);
  await evaluate(`__t.button('Publish the album and artist feeds').click(); return true;`);
  const noAbout = await waitFor(`const e = __t.section().querySelector('.bucket-step .bucket-error'); return e && e.textContent`, 'artist save gate', 20000);
  ok('artist feed: the Save gate asks for the description before anything is written', /Artist feed/.test(noAbout) && /Description/i.test(noAbout) && (await publicText('artist-album-one.xml')) === null, noAbout);
  // The first artist write fails (the connection drops): the album feed is out, with a link to a GUID no feed has yet.
  await failNextArtistWrite();
  await evaluate(`__t.setVal(document.getElementById('bucket-artist-about'), 'A test artist from the sandbox.'); __t.button('Publish the album and artist feeds').click(); return true;`);
  const failed = await waitFor(`const e = __t.section().querySelector('.bucket-step .bucket-error'); return e && e.textContent`, 'artist write failure', 30000);
  ok('artist feed: a failed artist write says the album feed is published, and asks for Publish again', /album feed is published, but the artist feed was not written/.test(failed) && /Publish again/.test(failed) && (await publicText('artist-album-one.xml')) !== null && (await publicText('publisher.xml')) === null, failed);
  // A reload makes a new random GUID for a new artist feed, so the album's link names a GUID that no feed has.
  // Wait for the editor's draft save (500 ms after the last change): this script changes the album
  // faster than that, so without the wait the reload brings back the album from before the upload.
  await waitFor(`const a = JSON.parse(localStorage.getItem('msp2-album-data')); return a.tracks[0]?.enclosureUrl && a.publisher?.feedUrl?.endsWith('/publisher.xml')`, 'draft saved', 5000);
  await load();
  await waitFor(`return !!__t.button('Connect my storage', __t.section())`, 'connect button after the failed artist write');
  await connectMemoryOnly();
  await waitFor(`return document.getElementById('bucket-slug')?.value === 'artist-album-one'`, 'artist album one folder again', 20000);
  await waitFor(`const box = document.querySelector('#bucket-artist-feed input[type=checkbox]'); return box && !box.disabled`, 'artist switch after the read');
  await evaluate(`const box = document.querySelector('#bucket-artist-feed input[type=checkbox]'); if (!box.checked) box.click(); return true;`);
  await waitFor(`return !!document.getElementById('bucket-artist-about')`, 'artist fields again');
  ok('artist feed: the album\'s own link to publisher.xml is not taken for another publisher after that', await evaluate(`return !document.querySelector('#bucket-artist-feed .bucket-warning') && !!__t.button('Publish the changes and the artist feed') && !__t.button('Publish the changes and the artist feed').disabled`));
  await evaluate(`__t.setVal(document.getElementById('bucket-artist-about'), 'A test artist from the sandbox.'); __t.button('Publish the changes and the artist feed').click(); return true;`);
  const first = await waitFor(`const m = [...__t.section().querySelectorAll('.bucket-message')].find(m => m.textContent.includes('artist feed is published') || m.classList.contains('bucket-error')); return m && m.textContent`, 'artist publish', 30000);
  ok('artist feed: Publish again writes the artist feed and repairs the album\'s link', /The artist feed is published too/.test(first), first);
  const pub1 = await publicText('publisher.xml');
  const album1 = await publicText('artist-album-one.xml');
  const guid1 = await evaluate(`return [...document.querySelectorAll('input')].find(i => i.closest('.form-group')?.innerText.includes('Podcast GUID'))?.value`);
  const pubGuid = (pub1 || '').match(/<podcast:guid>([^<]+)<\/podcast:guid>/)?.[1];
  ok('artist feed: publisher.xml is a publisher feed with a self link and this album as a music remoteItem',
    !!pub1 && /<podcast:medium>publisher<\/podcast:medium>/.test(pub1) && pub1.includes(`<atom:link href="${S3}/${BUCKET}/publisher.xml" rel="self"`) &&
    pub1.includes(`feedGuid="${guid1}"`) && pub1.includes(`feedUrl="${S3}/${BUCKET}/artist-album-one.xml"`) && /medium="music"/.test(pub1) && pub1.includes('A test artist from the sandbox.') &&
    pub1.includes('<title>Test Artist</title>') && pub1.includes(artUrl),
    (pub1 || 'missing').slice(0, 200));
  ok('artist feed: the album feed points back with podcast:publisher (medium publisher, the artist feed GUID and address)',
    !!album1 && !!pubGuid && new RegExp(`<podcast:publisher>\\s*<podcast:remoteItem medium="publisher" feedGuid="${pubGuid}" feedUrl="${S3.replace(/[.]/g, '\\.')}/${BUCKET}/publisher\\.xml"`).test(album1));
  ok('artist feed: the album on screen now names the artist feed (Publisher Feed section)', await evaluate(`return document.querySelector('input[placeholder="https://example.com/publisher-feed.xml"]').value === '${S3}/${BUCKET}/publisher.xml'`));
  ok('artist feed: podcast apps can be told about both feeds (refused here: http test address)', /https address/.test(await evaluate(`return __t.section().querySelector('.bucket-pi')?.innerText || ''`)));

  await newAlbum('Artist Album Two');
  await waitFor(`return document.getElementById('bucket-slug')?.value === 'artist-album-two'`, 'artist album two folder', 20000);
  ok('artist feed: a new album gets its own folder, not the last album\'s', true);
  ok('artist feed: a second album in the bucket finds the artist feed (switch on, fields from publisher.xml)', await waitFor(`const box = document.querySelector('#bucket-artist-feed input[type=checkbox]'); return box && box.checked && document.getElementById('bucket-artist-about')?.value === 'A test artist from the sandbox.' && __t.text().includes('Albums in it now: Artist Album One')`, 'artist feed found', 15000));
  ok('artist feed: the second album uploads its song and cover', /2 uploaded/.test(await uploadSong('02 Second Song.mp3')));
  await evaluate(`__t.button('Publish the album and artist feeds').click(); return true;`);
  const second = await waitFor(`const m = [...__t.section().querySelectorAll('.bucket-message')].find(m => m.textContent.includes('artist feed is published') || m.classList.contains('bucket-error')); return m && m.textContent`, 'artist publish two', 30000);
  const pub2 = await publicText('publisher.xml');
  const items = [...(pub2 || '').matchAll(/<podcast:remoteItem [^>]*feedUrl="([^"]+)"/g)].map(m => m[1].split('/').pop());
  ok('artist feed: publisher.xml now lists both albums in order, with the same GUID', /artist feed is published too/.test(second) && items.join(',') === 'artist-album-one.xml,artist-album-two.xml' && pub2.includes(`<podcast:guid>${pubGuid}</podcast:guid>`), items.join(','));

  await newAlbum('Label Album');
  await waitFor(`return document.getElementById('bucket-slug')?.value === 'label-album'`, 'label album folder', 20000);
  await evaluate(`__t.setVal(document.querySelector('input[placeholder="https://example.com/publisher-feed.xml"]'), 'https://label.example.com/feed.xml'); return true;`);
  ok('artist feed: an album that names another publisher (a label) is refused, and Publish is off', await waitFor(`const warn = __t.section().querySelector('#bucket-artist-feed .bucket-warning'); const btn = __t.button('Publish the album and artist feeds'); return warn && warn.textContent.includes('another publisher') && btn && btn.disabled`, 'label refused', 15000));
  ok('artist feed: no line says the label album is added', await evaluate(`const t = document.getElementById('bucket-artist-feed').innerText; return !t.includes('is added when you publish') && !t.includes('this album is its first')`));
  ok('artist feed: the artist feed was not changed by the refused album', (await publicText('publisher.xml')) === pub2);
  await evaluate(`__t.setVal(document.getElementById('bucket-slug'), 'publisher'); return true;`);
  ok('artist feed: the folder name "publisher" is refused (it would take publisher.xml), and no upload or publish step shows', await waitFor(`const err = __t.section().querySelector('.bucket-step .bucket-error'); return err?.textContent.includes('kept for your artist feed') && !err.textContent.includes('1 to 60') && !document.getElementById('bucket-slug').readOnly && !document.getElementById('bucket-artist-feed') && !__t.section().querySelector('input[type=file]')`, 'publisher folder refused', 10000).catch(() => false));

  // ── Feed updates: an album from an older MSP hears about the panel (src/data/feedUpdates.ts, version 2) ──
  const oldDraft = async (publisher) => {
    await sleep(700); // past the app's 500 ms draft save, which would write its own state over this one
    await evaluate(`
      const a = JSON.parse(localStorage.getItem('msp2-album-data'));
      a.generator = 'MSP 2.0 - Music Side Project Studio';
      a.podcastGuid = crypto.randomUUID();
      a.publisher = ${JSON.stringify(publisher)};
      localStorage.setItem('msp2-album-data', JSON.stringify(a));
      return true;`);
    await load();
  };
  const entryText = `return [...document.querySelectorAll('.feed-updates-item')].find(li => li.textContent.includes('Your own storage, with an artist feed'))`;
  await oldDraft(undefined);
  ok('feed updates: an album from an older MSP lists the storage panel in the banner', await waitFor(`${entryText.replace('return ', 'return !!')}`, 'banner entry', 15000));
  // Close the panel first, so the button has to open it.
  await evaluate(`__t.section().querySelector('.section-header').click(); return true;`);
  await waitFor(`return __t.section().querySelector(':scope > .section-content').classList.contains('collapsed')`, 'panel closed');
  await evaluate(`const li = (() => { ${entryText} })(); li.querySelector('button').click(); return true;`);
  ok('feed updates: its button opens the panel and brings it into view', await waitFor(`const sec = document.getElementById('section-bucket-upload'); const r = sec.getBoundingClientRect(); return !sec.querySelector(':scope > .section-content').classList.contains('collapsed') && r.top < innerHeight && r.bottom > 0`, 'panel shown', 10000));
  await oldDraft({ feedGuid: '11111111-2222-4333-8444-555555555555', feedUrl: 'https://label.example.com/feed.xml' });
  // The banner has no other entry for this album, so check that the draft loaded before trusting "no entry".
  await waitFor(`return document.querySelector('input[placeholder="https://example.com/publisher-feed.xml"]')?.value === 'https://label.example.com/feed.xml'`, 'label draft loaded');
  await sleep(500);
  ok('feed updates: an album that already names a publisher does not get the entry', await evaluate(`${entryText.replace('return ', 'return !')}`));

  // ── No key, no secret in any request to MSP's own origin, ever ──
  const toApp = requests.filter(r => r.url.startsWith(APP));
  const leakToApp = toApp.filter(r => JSON.stringify(r).includes(KEY_ID) || JSON.stringify(r).includes(SECRET));
  ok('no request to MSP\'s origin carries the key ID or the secret', leakToApp.length === 0, `${toApp.length} requests checked`);
  const secretAnywhere = requests.filter(r => JSON.stringify(r).includes(SECRET));
  ok('the secret is in no request at all (only signatures go out)', secretAnywhere.length === 0, `${requests.length} requests checked`);
  const keyIdHosts = new Set(requests.filter(r => r.url !== '(extra)' && JSON.stringify(r).includes(KEY_ID)).map(r => new URL(r.url).host));
  ok('the key ID goes only to the bucket host', [...keyIdHosts].every(h => h === new URL(S3).host), [...keyIdHosts].join(','));
  ok('no /api request reached production (all answered locally)', true, apiCalls.length ? apiCalls.join(', ') : 'none made');
  ok('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' || '));
}

try {
  await main();
} catch (e) {
  ok('script', false, e.message);
  try { await shot('zz-failure'); } catch { /* ignore */ }
} finally {
  try {
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    const b = new WebSocket(webSocketDebuggerUrl);
    await new Promise((res, rej) => { b.onopen = res; b.onerror = rej; });
    b.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  } catch { chrome.kill('SIGTERM'); }
  await new Promise(r => chrome.once('exit', r).once('error', r) && setTimeout(r, 5000));
  rmSync(profile, { recursive: true, force: true });
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  writeFileSync(`${S}/results.json`, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
}
