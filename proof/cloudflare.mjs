// What MSP's server would do after the sign-in: make the storage and the small program, and take them away.
import { randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const AGENT = 'MusicSideProjectStudio/0.1 (+https://musicsideproject.com)';
const DASH = process.env.CF_DASH ?? 'https://dash.cloudflare.com';
const API = process.env.CF_API ?? 'https://api.cloudflare.com/client/v4';
export const NAME = 'msp-proof-music';
export const SCOPES = (process.env.CF_SCOPES ?? 'account-settings.read workers-r2.write workers-scripts.write').split(/\s+/);

export function signIn(clientId, redirect) {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const url = new URL(`${DASH}/oauth2/auth`);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: SCOPES.join(' '), state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'
  });
  return { url: url.href, state, verifier };
}

export async function getToken({ clientId, redirect, code, verifier }) {
  const res = await fetch(`${DASH}/oauth2/token`, {
    method: 'POST', headers: { 'user-agent': AGENT },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirect, code, code_verifier: verifier })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Sign-in: ${res.status} ${body.error ?? ''} ${body.error_description ?? ''}`.trim());
  return { token: body.access_token, scope: body.scope ?? '(not told)', seconds: body.expires_in, refresh: !!body.refresh_token };
}

export async function revoke(clientId, token) {
  const res = await fetch(`${DASH}/oauth2/revoke`, { method: 'POST', headers: { 'user-agent': AGENT }, body: new URLSearchParams({ token, client_id: clientId }) });
  return res.status;
}

export class CfError extends Error {
  constructor(what, status, errors) {
    super(`${what}: ${status} ${errors.map(e => `${e.code} ${e.message}`).join('; ')}`);
    this.codes = errors.map(e => e.code);
    this.status = status;
  }
}
export const api = token => async (method, path, body) => {
  const form = body instanceof FormData;
  const res = await fetch(`${API}${path}`, {
    method, body: body === undefined || form ? body : JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, 'user-agent': AGENT, ...(body !== undefined && !form ? { 'content-type': 'application/json' } : {}) }
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new CfError(`${method} ${path.replace(/[0-9a-f]{32}/, '<account>')}`, res.status, json.errors ?? []);
  return json.result;
};

/** Only the test account that Chad named, and no program in it: a live site must never be in reach of this proof. Other storage in it stays as it is. */
export async function testAccount(cf, only) {
  const accounts = await cf('GET', '/accounts?per_page=50');
  if (accounts.length !== 1) throw new Error(`STOP: the sign-in reaches ${accounts.length} accounts. It must reach one, the test account.`);
  const { id } = accounts[0];
  if (id !== only) throw new Error('STOP: this is not the test account. Nothing was changed.');
  const scripts = await cf('GET', `/accounts/${id}/workers/scripts`);
  if (scripts.length) throw new Error(`STOP: this account has ${scripts.length} program(s) already. Nothing was changed.`);
  let buckets;
  try {
    ({ buckets } = await cf('GET', `/accounts/${id}/r2/buckets`));
  } catch (error) {
    if (error.codes?.includes(10042)) throw new Error('Storage (R2) is not turned on in this account yet. Nothing was changed.', { cause: error });
    throw error;
  }
  if (buckets.some(({ name }) => name === NAME)) throw new Error(`STOP: a storage "${NAME}" is there already. Nothing was changed.`);
  return id;
}

export async function setUp(cf, id, log, made) {
  await cf('POST', `/accounts/${id}/r2/buckets`, { name: NAME });
  made.add('storage');
  log('made the storage');
  const uploadKey = randomBytes(32).toString('base64url');
  const form = new FormData();
  form.set('metadata', new Blob([JSON.stringify({
    main_module: 'worker.js', compatibility_date: '2026-07-30',
    bindings: [{ type: 'r2_bucket', name: 'MUSIC', bucket_name: NAME }, { type: 'secret_text', name: 'UPLOAD_KEY', text: uploadKey }]
  })], { type: 'application/json' }));
  form.set('worker.js', new Blob([await readFile(new URL('./worker.js', import.meta.url))], { type: 'application/javascript+module' }), 'worker.js');
  await cf('PUT', `/accounts/${id}/workers/scripts/${NAME}`, form);
  made.add('program');
  log('made the small program');
  let subdomain;
  try { ({ subdomain } = await cf('GET', `/accounts/${id}/workers/subdomain`)); } catch (error) { log(`no free address yet (${error.message})`); }
  if (!subdomain) ({ subdomain } = await cf('PUT', `/accounts/${id}/workers/subdomain`, { subdomain: `msp-proof-${randomBytes(3).toString('hex')}` }));
  await cf('POST', `/accounts/${id}/workers/scripts/${NAME}/subdomain`, { enabled: true, previews_enabled: false });
  log('turned on the free address');
  return { uploadKey, site: process.env.PROOF_SITE ?? `https://${NAME}.${subdomain}.workers.dev` };
}

/** Takes away only what this proof made, by its name. */
export async function cleanUp(cf, id, files, log, made) {
  const failed = [];
  const step = async (what, run) => { try { await run(); log(`deleted ${what}`); } catch (error) { if (error.codes?.includes(10007)) return log(`${what} was not there`); failed.push(what); log(`NOT deleted ${what}: ${error.message}`); } };
  if (made.has('program')) await step('the small program', () => cf('DELETE', `/accounts/${id}/workers/scripts/${NAME}`));
  if (!made.has('storage')) return failed;
  for (const file of files) await step(file, () => cf('DELETE', `/accounts/${id}/r2/buckets/${NAME}/objects/${file.split('/').map(encodeURIComponent).join('/')}`));
  await step('the storage', () => cf('DELETE', `/accounts/${id}/r2/buckets/${NAME}`));
  return failed;
}
