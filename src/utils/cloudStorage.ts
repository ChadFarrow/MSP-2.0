// "Connect Cloudflare" on "Add your songs" (/add): the sign-in, and the upload into the artist's own storage.
//
// The artist signs in at Cloudflare in the same tab and comes back to /add?code&state. MSP's server
// (api/storage-connect.ts) makes the storage and answers with an address and a key for uploads. The files
// go from this browser straight to that address. Keep the key only in the page and in
// the sessionStorage of its tab: never in localStorage, IndexedDB, the feeds or MSP's list.
import { apiFetch } from './api';
import { CATALOG_FILE, MSP_FOLDER } from './dropCatalog';
import { bytesOf, GoneError, musicFolderUrl, sumOf } from './dropRelease';
import type { MusicFile } from './dropZip';

const SIGN_IN = 'https://dash.cloudflare.com/oauth2/auth';
/** In sessionStorage: what the page must still know when Cloudflare sends the artist back. */
const PENDING = 'msp2-connect';
/** In sessionStorage too: the sign-in of this tab, so that it lives through a refresh (Chad, 2026-12-28). */
const SIGNED_IN = 'msp2-signed-in';

export interface Client { clientId: string; scopes: string }
export interface Storage { site: string; key: string }
/** `known`: MSP was there before, so there can be music. */
export type Connected = { storage: Storage; known: boolean } | { problem: string; nothing?: true };

/** The storage that MSP made, at Cloudflare's free address. Cloudflare means that address for tests only. */
export const isFreeAddress = (site: string): boolean => /^https:\/\/msp-music\.[a-z0-9-]+\.workers\.dev(\/|$)/.test(site);
/** The address that MSP makes on the artist's domain (ownAddress() in api/_utils/cloudflare.ts). */
const isOwnAddress = (site: string): boolean => /^https:\/\/(?:msp-)?music\.(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(site);
/** Does MSP send the files itself? `cloud`: the storage that the artist connected last. */
export const isDirect = (site: string, cloud?: string): boolean => isFreeAddress(site) || (!!cloud && musicFolderUrl(site) === musicFolderUrl(cloud));
/** What the artist typed, as a plain domain: "https://www.YourBand.com/" is "yourband.com". Null when it is none. */
export function plainDomain(typed: string): string | null {
  const host = typed.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '').replace(/\.$/, '');
  return /^(?=.{4,240}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host) ? host : null;
}
/** The free address is for a test with one song (Chad, 2026-12-24). All the music needs a domain of the artist. */
export const isOverFreeLimit = (site: string, songs: number): boolean => isFreeAddress(site) && songs > 1;

/** Null: this MSP has no sign-in at Cloudflare, so the page does not offer it. */
export async function loadClient(): Promise<Client | null> {
  try {
    const { clientId, scopes } = await (await apiFetch('/api/storage-connect')).json() as Partial<Client>;
    return typeof clientId === 'string' && clientId && typeof scopes === 'string' ? { clientId, scopes } : null;
  } catch {
    return null;
  }
}

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)));
const redirect = (): string => `${window.location.origin}/add`;

/** `update`: the artist said yes to putting their changes online, and only the sign-in was missing. `open`: they come back for music that they added before. */
export type Why = 'update' | 'open';

/** The address of Cloudflare's sign-in page. The page goes there next. */
export async function signInUrl({ clientId, scopes }: Client, domain = '', why?: Why): Promise<string> {
  const state = random();
  const verifier = random();
  sessionStorage.setItem(PENDING, JSON.stringify({ state, verifier, domain, ...(why ? { why } : {}) }));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return `${SIGN_IN}?${new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirect(), scope: scopes, state, code_challenge: challenge, code_challenge_method: 'S256'
  })}`;
}

/** `domain`: what the artist typed before the sign-in, or ''. */
export interface SignInAnswer { code: string; verifier: string; domain: string; why?: Why }

/**
 * What Cloudflare sent back in the address, or null when this is no return from there. Takes it out of
 * the address and out of the browser: it works once. `problem`: the artist stopped, or this browser did
 * not ask for it.
 */
export function takeAnswer(): SignInAnswer | { problem: string; domain: string; why?: Why } | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!params.has('state') || (!code && !params.has('error'))) return null;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  let pending: { state?: unknown; verifier?: unknown; domain?: unknown; why?: unknown } | null = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null');
    sessionStorage.removeItem(PENDING);
  } catch { /* as if nothing was asked */ }
  const domain = typeof pending?.domain === 'string' ? pending.domain : '';
  const why = pending?.why === 'update' || pending?.why === 'open' ? { why: pending.why as Why } : {};
  if (!pending || pending.state !== params.get('state') || typeof pending.verifier !== 'string') return { problem: PROBLEMS.expired, domain, ...why };
  return code ? { code, verifier: pending.verifier, domain, ...why } : { domain, ...why, problem: params.get('error') === 'access_denied' ? 'You stopped on the page of Cloudflare. Nothing changed there.' : PROBLEMS.refused };
}

/** The page offers the way to the guide next to this one. */
export const R2_OFF = 'The storage is not on in this Cloudflare account yet. Turn on R2 first, in step 1 of the guide. Then come back and sign in again.';

const PROBLEMS: Record<string, string> = {
  nothing: 'MSP found no music in this Cloudflare account, and made nothing there. Did you use another account before? Then sign in to that one. If you are new here, follow the steps above.',
  expired: 'This sign-in is too old, or it was used already. Sign in again.',
  'no-account': 'Cloudflare gave MSP no account. Sign in again, and choose your account on the page of Cloudflare.',
  accounts: 'You chose more than one account. Sign in again, and choose only one on the page of Cloudflare.',
  'r2-off': R2_OFF,
  email: 'Cloudflare wants to know that your email address is yours. Look for its email, and choose the link in it. Then sign in again.',
  'name-taken': 'This account already has something with the name “msp-music” that MSP did not make. MSP did not change it. Use another Cloudflare account for your music.',
  'no-domain': 'Cloudflare does not find this domain in your account. Look at the spelling, and choose the account in which you bought it. A domain that you bought a moment ago can need some minutes. A domain from another company works only when Cloudflare manages it.',
  'domain-taken': 'Your domain already uses the names “music” and “msp-music” for something else. MSP did not change them. Free one of them in Cloudflare, or use another domain.',
  refused: 'Cloudflare did not let MSP make the storage. Sign in again. If it fails again, look on the Cloudflare website for a message about your account.'
};

/** Makes the storage, or finds it again. That takes some seconds. */
export async function makeStorage({ code, verifier, domain, why }: SignInAnswer, artist: string): Promise<Connected> {
  try {
    const response = await apiFetch('/api/storage-connect', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, verifier, redirect: redirect(), artist: artist.slice(0, 300), domain, ...(why === 'open' ? { open: true } : {}) })
    });
    if (response.status === 429) return { problem: 'You signed in many times. Wait an hour, then sign in again.' };
    const { site, key, known, problem } = await response.json() as Record<string, unknown>;
    if (response.ok && typeof site === 'string' && (isFreeAddress(site) || isOwnAddress(site)) && typeof key === 'string') return { storage: { site, key }, known: known === true };
    return { problem: PROBLEMS[String(problem)] ?? PROBLEMS.refused, ...(problem === 'nothing' ? { nothing: true as const } : {}) };
  } catch {
    return { problem: 'MSP got no answer. Look at your internet connection, then sign in again.' };
  }
}

/** `used`: when the artist last did something here. */
export function rememberStorage({ site, key }: Storage, used: number): void {
  try {
    sessionStorage.setItem(SIGNED_IN, JSON.stringify({ site, key, used }));
  } catch {
    // Then the sign-in ends with a refresh.
  }
}

export function forgetStorage(): void {
  try {
    sessionStorage.removeItem(SIGNED_IN);
  } catch {
    // Nothing was kept there.
  }
}

export function recallStorage(): { storage: Storage; used: number } | null {
  try {
    const { site, key, used } = JSON.parse(sessionStorage.getItem(SIGNED_IN) ?? '{}') as Record<string, unknown>;
    return typeof site === 'string' && (isFreeAddress(site) || isOwnAddress(site)) && typeof key === 'string' && typeof used === 'number' ? { storage: { site, key }, used } : null;
  } catch {
    return null;
  }
}

/** The key ends now, not only on this page: the program in the storage takes it no more. False: it did not hear that, and the key ends by itself (KEY_LIFE_MS in api/_utils/cloudflare.ts). */
export const endKey = ({ site, key }: Storage): Promise<boolean> =>
  fetch(`${site}/msp/sign-out`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: key, keepalive: true, signal: AbortSignal.timeout(10_000) }).then(({ ok }) => ok, () => false);

/** `connect`: the key is too old. `stopped`: the artist said no to a question. `gone`: somebody deleted a song of this page in the storage. `other` and `unread`: as in dropMerge.ts. The other two can go away by themselves. */
export class SendError extends Error {
  readonly why: 'address' | 'connect' | 'upload' | 'stopped' | 'gone' | 'other' | 'unread';
  /** Of what: only for `gone`, `other` and `unread`. */
  readonly song: string;
  constructor(why: SendError['why'], song = '') {
    super(why);
    this.why = why;
    this.song = song;
  }
}

export interface Sending {
  /** Null while Cloudflare still makes the address. */
  now: number | null;
  /** Of the file `now`, 0 to 1. */
  part: number;
  /** Of all files, 0 to 1. */
  all: number;
}

const wait = (ms: number): Promise<void> => new Promise(ok => { setTimeout(ok, ms); });

/** XMLHttpRequest, because fetch does not tell how much of an upload is done. 0: no answer. */
function put(url: string, file: Blob, headers: Record<string, string>, onPart: (part: number) => void): Promise<number> {
  return new Promise(ok => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = ({ loaded, total }) => onPart(total ? loaded / total : 0);
    request.onload = () => ok(request.status);
    request.onerror = () => ok(0);
    request.onabort = () => ok(0);
    request.send(file);
  });
}

interface SendTools { fetch?: typeof fetch; put?: typeof put; wait?: typeof wait; now?: () => number }

/** A new name at Cloudflare has no certificate for some minutes. */
const ADDRESS_MS = 10 * 60_000;
/** For some seconds after a sign-in, the program can still be the one before: it knows only the old key (401), or not yet the folder `msp` (404). */
const NEW_KEY_MS = 60_000;

/** Puts the files in the storage, one after the other. A file that is there already is not sent again. `plan`: the files, asked once the address answers, because they depend on what is there. Null: the artist said no. */
export async function sendMusic(plan: () => Promise<MusicFile[] | null>, { site, key }: Storage, onChange: (now: Sending) => void, tools: SendTools = {}): Promise<void> {
  const { fetch: ask = fetch, put: send = put, wait: pause = wait, now: clock = Date.now } = tools;
  const begin = clock();
  const head = (url: string) => ask(url, { method: 'HEAD', cache: 'no-store' }).catch(() => null);

  onChange({ now: null, part: 0, all: 0 });
  // Every answer that the browser may read comes from our program, "not found" too.
  while (!(await head(`${site}/${MSP_FOLDER}/${CATALOG_FILE}`))) {
    if (clock() - begin > ADDRESS_MS) throw new SendError('address');
    await pause(4000);
  }
  const files = await plan();
  if (!files) throw new SendError('stopped');
  const total = files.reduce((sum, { file }) => sum + file.size, 0) || 1;

  let done = 0;
  for (const [i, { path, file, label }] of files.entries()) {
    const url = `${site}/${path}`;
    const show = (part: number) => onChange({ now: i, part, all: (done + part * file.size) / total });
    show(0);
    if (!(file instanceof Blob)) {
      // It came from a storage. That is this one, but for an artist who moved to another account.
      const there = await head(url);
      if (there?.ok && (url === file.at || there.headers.get('content-length') === String(file.size))) {
        show(1);
        done += file.size;
        continue;
      }
    }
    const bytes = await bytesOf(file, ask).catch(error => { throw error instanceof GoneError ? new SendError('gone', `“${label}”`) : new SendError('upload'); });
    const sha256 = await sumOf(bytes);
    if ((await head(url))?.headers.get('x-sha256') !== sha256) {
      const started = clock();
      for (let failed = 0; ;) {
        const status = await send(url, bytes, { authorization: `Bearer ${key}`, 'x-sha256': sha256 }, show);
        if (status === 201) break;
        if (status === 401 || status === 404) {
          if (clock() - started > NEW_KEY_MS) throw new SendError('connect');
        } else {
          failed += 1;
          if (failed === 4) throw new SendError('upload');
        }
        show(0);
        await pause(3000);
      }
    }
    show(1);
    done += file.size;
  }
}
