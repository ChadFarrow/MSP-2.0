import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { MUSIC_WORKER } from './musicWorker.js';
import { USER_AGENT } from './userAgent.js';

/**
 * What MSP does in an artist's own Cloudflare account after they press "Authorize": one bucket and one
 * small program, both named STORAGE_NAME, and the address of that program on the artist's domain. Nothing else in the account is read or changed, although the
 * permission covers all of its storage and programs. Keep it so: an artist can have a live site there.
 */
const DASH = 'https://dash.cloudflare.com/oauth2';
const API = 'https://api.cloudflare.com/client/v4';

/** The page takes the sign-in's scopes from here. The dashboard cannot give a client `workers-scripts.write`; the API can. */
export const SCOPES = 'account-settings.read workers-r2.write workers-scripts.write';
export const STORAGE_NAME = 'msp-music';
/** Long enough for a whole catalog on a slow line. */
const KEY_LIFE_MS = 12 * 3600_000;
const TIMEOUT_MS = 15_000;
/** For all calls that make the storage. The rest of the 60 seconds of the function (vercel.json) is to end the sign-in. */
const SETUP_MS = 30_000;

/** What went wrong, as a word that the page has a text for. */
export type StorageProblem = 'expired' | 'no-account' | 'accounts' | 'r2-off' | 'email' | 'name-taken' | 'no-domain' | 'domain-taken' | 'nothing' | 'refused';
export class StorageError extends Error {
  readonly problem: StorageProblem;
  constructor(problem: StorageProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** The path has no account number, so that a log line can hold the message. */
class CfError extends Error {
  readonly status: number;
  readonly codes: number[];
  constructor(what: string, status: number, codes: number[]) {
    super(`${what.replace(/[0-9a-f]{32}/g, '<account>')}: ${status} ${codes.join(' ')}`);
    this.status = status;
    this.codes = codes;
  }
}

const REVOKE_MS = 4000;

const post = (path: string, body: Record<string, string>) => fetch(`${DASH}/${path}`, {
  method: 'POST', headers: { 'User-Agent': USER_AGENT }, body: new URLSearchParams(body), signal: AbortSignal.timeout(path === 'revoke' ? REVOKE_MS : TIMEOUT_MS)
});

/** The answer of the sign-in for a token. `verifier` proves that the same browser asked (PKCE). */
export async function getToken(clientId: string, { code, verifier, redirect }: { code: string; verifier: string; redirect: string }): Promise<string> {
  const response = await post('token', { grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirect, code, code_verifier: verifier });
  const body = await response.json().catch(() => null) as { access_token?: unknown } | null;
  if (!response.ok || typeof body?.access_token !== 'string') throw new StorageError('expired');
  return body.access_token;
}

/** MSP needs the token for one request only. A second try, because the page says that MSP ends the sign-in. */
export async function endToken(clientId: string, token: string): Promise<void> {
  let status = 0;
  for (let tries = 0; tries < 2; tries += 1) {
    const response = await post('revoke', { token, client_id: clientId }).catch(() => null);
    if (response?.ok) return;
    status = response?.status ?? 0;
  }
  console.error('storage-connect: the sign-in did not end:', status);
}

type Call = <T>(method: string, path: string, body?: object | FormData) => Promise<T>;

const caller = (token: string, end: AbortSignal): Call => async <T>(method: string, path: string, body?: object | FormData): Promise<T> => {
  const isForm = body instanceof FormData;
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: isForm ? body : body && JSON.stringify(body),
    signal: AbortSignal.any([end, AbortSignal.timeout(TIMEOUT_MS)])
  });
  const json = await response.json().catch(() => null) as { success?: boolean; result?: T; errors?: { code?: number }[] } | null;
  if (!response.ok || !json || json.success === false) throw new CfError(`${method} ${path}`, response.status, (json?.errors ?? []).map(({ code }) => Number(code)));
  return json.result as T;
};

/** The one account that the artist chose on Cloudflare's page. */
async function onlyAccount(cf: Call): Promise<string> {
  const accounts = await cf<{ id: string }[]>('GET', '/accounts?per_page=5');
  if (accounts.length !== 1) throw new StorageError(accounts.length === 0 ? 'no-account' : 'accounts');
  if (!/^[0-9a-f]{32}$/.test(accounts[0].id)) throw new StorageError('refused');
  return accounts[0].id;
}

/** Has the bucket a file whose name begins like this? */
const hasFile = async (cf: Call, account: string, prefix: string): Promise<boolean> =>
  (await cf<unknown[]>('GET', `${account}/r2/buckets/${STORAGE_NAME}/objects?per_page=1&prefix=${prefix}`)).length > 0;

/** `ours`: MSP's program is there, and so the bucket is MSP's too. */
async function makeBucket(cf: Call, account: string, ours: boolean): Promise<void> {
  try {
    const { buckets } = await cf<{ buckets: { name: string }[] }>('GET', `${account}/r2/buckets?name_contains=${STORAGE_NAME}`);
    if (!buckets.some(({ name }) => name === STORAGE_NAME)) await cf('POST', `${account}/r2/buckets`, { name: STORAGE_NAME });
    else if (!ours) {
      // The program would make `music/` public. MSP's own list says that it is MSP's, when only the program is gone.
      if ((await hasFile(cf, account, 'music/')) && !(await hasFile(cf, account, 'msp/'))) throw new StorageError('name-taken');
    }
  } catch (error) {
    throw error instanceof CfError && error.codes.includes(10042) ? new StorageError('r2-off') : error;
  }
}

interface Binding { type: string; name: string; bucket_name?: string }

const scriptPath = (account: string): string => `${account}/workers/scripts/${STORAGE_NAME}`;

/** Is MSP's program there? Another program with this name stays as it is. */
async function hasWorker(cf: Call, account: string): Promise<boolean> {
  const scripts = await cf<{ id: string }[]>('GET', `${account}/workers/scripts`);
  if (!scripts.some(({ id }) => id === STORAGE_NAME)) return false;
  const { bindings = [] } = await cf<{ bindings?: Binding[] }>('GET', `${scriptPath(account)}/settings`);
  const isOurs = bindings.some(({ type, name, bucket_name }) => type === 'r2_bucket' && name === 'MUSIC' && bucket_name === STORAGE_NAME);
  if (!isOurs) throw new StorageError('name-taken');
  return true;
}

/** Puts the program there, or the newest one over MSP's old one. `home`: the free address leads to this domain. */
async function putWorker(cf: Call, account: string, key: string, home: string | null): Promise<void> {
  const form = new FormData();
  form.set('metadata', new Blob([JSON.stringify({
    main_module: 'worker.js',
    compatibility_date: '2026-07-30',
    bindings: [
      { type: 'r2_bucket', name: 'MUSIC', bucket_name: STORAGE_NAME },
      { type: 'secret_text', name: 'UPLOAD_KEY', text: key },
      { type: 'plain_text', name: 'UPLOAD_UNTIL', text: String(Date.now() + KEY_LIFE_MS) },
      ...(home && DOMAIN.test(home) ? [{ type: 'plain_text', name: 'HOME', text: home }] : [])
    ]
  })], { type: 'application/json' }));
  form.set('worker.js', new Blob([MUSIC_WORKER], { type: 'application/javascript+module' }), 'worker.js');
  await cf('PUT', scriptPath(account), form);
}

/** The free address of the account: the one it has, or a new one with the name of the artist. */
async function accountName(cf: Call, account: string, artist: string): Promise<string> {
  const path = `${account}/workers/subdomain`;
  const has = await cf<{ subdomain?: string } | null>('GET', path).catch((error: unknown) => {
    if (error instanceof CfError && error.status === 404) return null;
    throw error;
  });
  if (has?.subdomain) return has.subdomain;
  const plain = artist.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '');
  const other = `${plain || 'music'}-${randomBytes(3).toString('hex')}`;
  const ask = async (subdomain: string) => (await cf<{ subdomain: string }>('PUT', path, { subdomain })).subdomain;
  if (plain.length < 3) return ask(other);
  // All of Cloudflare shares these names, so another artist can have this one.
  return ask(plain).catch((error: unknown) => {
    if (error instanceof CfError && error.status < 500) return ask(other);
    throw error;
  });
}

/** A plain host name, in small letters. */
export const DOMAIN = /^(?=.{4,240}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** The record of a new address needs a moment. A browser that asks before that keeps "no such address" for half an hour. */
const RECORD_MS = 5000;

/**
 * The address on the artist's own domain, or null when they have none here. A name in front of the
 * domain, because the domain itself can have a website. DO NOT let Cloudflare override anything: both
 * switches are false, so an address that is in use stays as it is.
 */
async function ownAddress(cf: Call, account: string, domain: string): Promise<string | null> {
  const path = `${account}/workers/domains`;
  const all = await cf<{ hostname: string; service: string }[]>('GET', `${path}?service=${STORAGE_NAME}`);
  const ours = all.filter(({ service }) => service === STORAGE_NAME).map(({ hostname }) => hostname);
  if (!domain) return ours[0] ?? null;
  // The page sends the whole address when it connects again.
  const names = /^(?:msp-)?music\.[^.]+\./.test(domain) ? [domain] : [`music.${domain}`, `${STORAGE_NAME}.${domain}`];
  const old = names.find(name => ours.includes(name));
  if (old) return old;
  for (const hostname of names) {
    try {
      await cf('PUT', path, { hostname, service: STORAGE_NAME, override_existing_origin: false, override_existing_dns_record: false });
      await wait(RECORD_MS);
      return hostname;
    } catch (error) {
      if (!(error instanceof CfError) || error.status >= 500) throw error;
      // 100116: another program has it. 100117: it has a DNS record.
      if (error.status === 409 || error.codes.some(code => code === 100116 || code === 100117)) continue;
      console.error('storage-connect:', error.message);
      throw new StorageError('no-domain');
    }
  }
  throw new StorageError('domain-taken');
}

export interface Storage {
  /** The public address of the bucket. The folder `music` is in it. */
  site: string;
  /** Lets this browser upload for some hours. */
  key: string;
  /** The storage can have music: the program was there before, and so was MSP's list. */
  known: boolean;
}

/** Safe to repeat: a second time it finds the same storage and only makes a new key. `open`: only find it. An account without it stays as it is. */
export async function makeStorage(token: string, artist: string, domain = '', open = false): Promise<Storage> {
  try {
    return await setUp(caller(token, AbortSignal.timeout(SETUP_MS)), artist, domain, open);
  } catch (error) {
    throw error instanceof CfError && error.codes.includes(10034) ? new StorageError('email') : error;
  }
}

async function setUp(cf: Call, artist: string, domain: string, open: boolean): Promise<Storage> {
  const account = `/accounts/${await onlyAccount(cf)}`;
  const again = await hasWorker(cf, account);
  if (open && !again) throw new StorageError('nothing');
  await makeBucket(cf, account, again);
  const key = randomBytes(32).toString('base64url');
  // Only a program that is there can get a domain. One of the last time is replaced after that, in one
  // go: when the domain fails, it stays as it was, and so does its redirect.
  if (!again) await putWorker(cf, account, key, null);
  const name = await accountName(cf, account, artist);
  await cf('POST', `${account}/workers/scripts/${STORAGE_NAME}/subdomain`, { enabled: true, previews_enabled: false });
  const own = await ownAddress(cf, account, domain);
  if (again || own) await putWorker(cf, account, key, own);
  // A wrong domain leaves an empty storage. The page must not wait for its new address, which needs minutes, to find nothing there.
  // An artist who comes back (`open`) always gets the look at the storage itself, and so does one for whom Cloudflare gives no answer.
  const known = again && (open || await hasFile(cf, account, 'msp/msp-catalog.json').catch(() => true));
  return { site: `https://${own ?? `${STORAGE_NAME}.${name}.workers.dev`}`, key, known };
}
