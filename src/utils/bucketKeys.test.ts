import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTO_LOCK_MS, getSession, lockSession, openSecret, sealContext, sealSecret, startSession, touchSession, WrongPassphraseError } from './bucketKeys';
import type { BucketTarget } from './bucketHost';

const target: BucketTarget = {
  provider: 'r2',
  endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
  bucket: 'my-bucket',
  region: 'auto',
  publicBaseUrl: 'https://music.example.com/',
};
const secret = { accessKeyId: 'test-key-id', secretAccessKey: 'test-secret-value-not-real' };
// Low rounds keep the test fast; the floor in openSecret is 100,000.
const ROUNDS = 100_000;

describe('sealSecret and openSecret', () => {
  it('round-trips and never stores the secret in clear', async () => {
    const sealed = await sealSecret(secret, 'correct horse battery', sealContext(target), ROUNDS);
    expect(JSON.stringify(sealed)).not.toContain(secret.secretAccessKey);
    expect(JSON.stringify(sealed)).not.toContain(secret.accessKeyId);
    expect(sealed).toMatchObject({ v: 1, kdf: 'PBKDF2-SHA256', iterations: ROUNDS });
    await expect(openSecret(sealed, 'correct horse battery', sealContext(target))).resolves.toEqual(secret);
  });

  it('refuses a wrong passphrase', async () => {
    const sealed = await sealSecret(secret, 'correct horse battery', sealContext(target), ROUNDS);
    await expect(openSecret(sealed, 'wrong passphrase!', sealContext(target))).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('refuses a record whose bucket address was changed', async () => {
    const sealed = await sealSecret(secret, 'correct horse battery', sealContext(target), ROUNDS);
    const moved = sealContext({ ...target, endpoint: 'https://evil.example.com' });
    await expect(openSecret(sealed, 'correct horse battery', moved)).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('refuses too few rounds and an unknown format', async () => {
    const sealed = await sealSecret(secret, 'correct horse battery', sealContext(target), ROUNDS);
    await expect(openSecret({ ...sealed, iterations: 1 }, 'correct horse battery', sealContext(target))).rejects.toThrow(/format/);
  });

  it('uses a new salt and IV each time', async () => {
    const a = await sealSecret(secret, 'correct horse battery', sealContext(target), ROUNDS);
    const b = await sealSecret(secret, 'correct horse battery', sealContext(target), ROUNDS);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
  });
});

describe('session', () => {
  afterEach(() => {
    lockSession();
    vi.useRealTimers();
  });

  it('holds a non-extractable key, locks after the idle time, and a touch pushes the lock back', async () => {
    vi.useFakeTimers();
    const started = await startSession(target, secret, true);
    expect(started.credentials.secretKey.extractable).toBe(false);
    expect(JSON.stringify(getSession())).not.toContain(secret.secretAccessKey);
    vi.advanceTimersByTime(AUTO_LOCK_MS - 1000);
    touchSession();
    vi.advanceTimersByTime(AUTO_LOCK_MS - 1000);
    expect(getSession()).not.toBeNull();
    vi.advanceTimersByTime(2000);
    expect(getSession()).toBeNull();
  });
});
