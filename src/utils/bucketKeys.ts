// The artist's bucket key: locked at rest, held in memory only while in use.
//
// - At rest: IndexedDB database "msp-bucket-keys", one record. The key ID and
//   the secret are sealed together with AES-256-GCM under a key derived from
//   the artist's passphrase (PBKDF2-SHA-256, 600,000 rounds: OWASP's figure
//   for that hash). The bucket address is the GCM additional data, so a record
//   whose address was edited no longer opens: a changed record can not send a
//   signed request to another host.
// - Never in localStorage, the feed state, Nostr sync, a backup, a log or any
//   request to MSP. It lives in one browser; a new computer needs the key again.
// - In use: the secret becomes a non-extractable CryptoKey (s3Sign.ts) and the
//   strings are dropped. The session locks itself after 15 minutes without an
//   upload, and on "Lock".
//
// What this does not do (stated to the artist in the panel): script running in
// MSP's page while the key is unlocked can use it. MSP limits that with a
// strict Content-Security-Policy (vercel.json), a key scoped to one bucket, and
// the lock.
import { importS3Secret } from './s3Sign';
import type { S3Credentials } from './s3Sign';
import type { BucketTarget } from './bucketHost';

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 10;
export const AUTO_LOCK_MS = 15 * 60 * 1000;

export interface SealedKey {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ct: string;
}

export interface BucketSecret {
  accessKeyId: string;
  secretAccessKey: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The GCM additional data: the record opens only for the bucket it was sealed for. */
export function sealContext(target: Pick<BucketTarget, 'endpoint' | 'bucket' | 'publicBaseUrl' | 'addressing' | 'region'>): string {
  // Path style and region "auto" keep the first format, so a key sealed before the presets still opens.
  const extra = `${target.addressing === 'virtual' ? '|virtual' : ''}${target.region && target.region !== 'auto' ? `|${target.region}` : ''}`;
  return `msp-bucket-key:v1:${target.endpoint}/${target.bucket}|${target.publicBaseUrl}${extra}`;
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function sealSecret(secret: BucketSecret, passphrase: string, context: string, iterations = PBKDF2_ITERATIONS): Promise<SealedKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const plain = encoder.encode(JSON.stringify({ a: secret.accessKeyId, s: secret.secretAccessKey }));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, plain);
  plain.fill(0);
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: toBase64(salt), iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase does not open the saved key.');
    this.name = 'WrongPassphraseError';
  }
}

export async function openSecret(sealed: SealedKey, passphrase: string, context: string): Promise<BucketSecret> {
  if (sealed.v !== 1 || sealed.kdf !== 'PBKDF2-SHA256' || !(sealed.iterations >= 100_000)) {
    throw new Error('The saved key uses a format this version of MSP does not know.');
  }
  const key = await deriveKey(passphrase, fromBase64(sealed.salt), sealed.iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: encoder.encode(context) },
      key,
      fromBase64(sealed.ct)
    );
  } catch {
    throw new WrongPassphraseError();
  }
  const parsed = JSON.parse(decoder.decode(plain)) as { a?: unknown; s?: unknown };
  new Uint8Array(plain).fill(0);
  if (typeof parsed.a !== 'string' || typeof parsed.s !== 'string') throw new WrongPassphraseError();
  return { accessKeyId: parsed.a, secretAccessKey: parsed.s };
}

// ── IndexedDB (browser only; not unit-tested: tests run in node) ──

export interface StoredBucket {
  id: 'default';
  target: BucketTarget;
  sealed: SealedKey;
  savedAt: string;
}

const DB_NAME = 'msp-bucket-keys';
const STORE = 'keys';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadStoredBucket(): Promise<StoredBucket | null> {
  if (typeof indexedDB === 'undefined') return null;
  const record = await withStore<StoredBucket | undefined>('readonly', store => store.get('default'));
  return record ?? null;
}

export async function saveStoredBucket(record: StoredBucket): Promise<void> {
  await withStore('readwrite', store => store.put(record));
}

export async function deleteStoredBucket(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await withStore('readwrite', store => store.delete('default'));
}

// ── The unlocked session (module state, shared by every mount of the panel) ──

export interface BucketSession {
  target: BucketTarget;
  credentials: S3Credentials;
  /** True when this key is also saved (locked) in this browser. */
  saved: boolean;
  lockAt: number;
}

let session: BucketSession | null = null;
let lockTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function armTimer() {
  if (lockTimer) clearTimeout(lockTimer);
  lockTimer = setTimeout(lockSession, AUTO_LOCK_MS);
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSession(): BucketSession | null {
  return session;
}

/** Start using a key. The secret string is turned into a CryptoKey here and not kept. */
export async function startSession(target: BucketTarget, secret: BucketSecret, saved: boolean): Promise<BucketSession> {
  const credentials: S3Credentials = {
    accessKeyId: secret.accessKeyId,
    secretKey: await importS3Secret(secret.secretAccessKey),
  };
  session = { target, credentials, saved, lockAt: Date.now() + AUTO_LOCK_MS };
  armTimer();
  emit();
  return session;
}

/** Push the lock back: call it at the start and the end of every upload. */
export function touchSession() {
  if (!session) return;
  session = { ...session, lockAt: Date.now() + AUTO_LOCK_MS };
  armTimer();
  emit();
}

export function lockSession() {
  if (lockTimer) clearTimeout(lockTimer);
  lockTimer = null;
  session = null;
  emit();
}
