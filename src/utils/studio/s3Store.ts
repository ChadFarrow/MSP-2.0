// Writes to an S3-type file host (R2, AWS S3, B2, …) straight from the
// browser, for "Studio's way" (docs/studio-parity.md). Every request is signed
// with s3Sign.ts (taken unchanged from PR #214) and goes to the bucket's S3 API
// address only; MSP's server never sees the key, the files or the requests.
//
// Differences from #214's bucketUpload.ts, on purpose:
// - Short names (01-first-song.mp3, cover.jpg) can be replaced, so a media
//   write always replaces (no If-None-Match "already there" shortcut), and the
//   cache time is minutes, not a year.
// - A folder change needs GET, PUT and DELETE on objects, so the bucket's CORS
//   rule also allows DELETE (STUDIO_CORS_POLICY).
// - The key lives in memory only, for one session: as in Studio, the artist gives it again each session (MSP: "Unlock with Key").
import { EMPTY_PAYLOAD_SHA256, encodeS3Path, encodeS3Segment, sha256HexOfString, signS3Request } from '../s3Sign';
import type { S3Credentials } from '../s3Sign';
import type { S3Place } from './fileHosts';

export const MEDIA_CACHE_CONTROL = 'public, max-age=300';
export const FEED_CACHE_CONTROL = 'public, max-age=60';
export const FEED_CONTENT_TYPE = 'application/rss+xml; charset=utf-8';
export const CHECK_FILE = 'msp-studio-check.txt';

/**
 * The bucket CORS rule for this branch: #214's rule (GET, HEAD, PUT and the
 * signing headers, ETag exposed) plus DELETE, which a folder change needs.
 */
export const STUDIO_CORS_POLICY = [
  {
    AllowedOrigins: ['*'],
    AllowedMethods: ['GET', 'HEAD', 'PUT', 'DELETE'],
    AllowedHeaders: [
      'range',
      'authorization',
      'x-amz-date',
      'x-amz-content-sha256',
      'content-type',
      'cache-control',
      'if-match',
      'if-none-match',
      'x-amz-acl',
    ],
    ExposeHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified'],
    MaxAgeSeconds: 86400,
  },
];

export interface S3Session {
  place: S3Place;
  credentials: S3Credentials;
  fetchFn?: typeof fetch;
  now?: () => Date;
}

/** A failure the page can show as it is: never a key, a header or a response body. */
export class S3StoreError extends Error {
  readonly kind: 'network' | 'auth' | 'no-bucket' | 'missing' | 'server';
  readonly status?: number;
  constructor(kind: S3StoreError['kind'], message: string, status?: number) {
    super(message);
    this.name = 'S3StoreError';
    this.kind = kind;
    this.status = status;
  }
}

const NETWORK_HINT =
  'The bucket did not answer the browser. Check the S3 API address, and the CORS rule on the bucket (it must allow GET, HEAD, PUT and DELETE, and the signing headers).';

async function failure(response: Response, key: string): Promise<S3StoreError> {
  const body = await response.text().catch(() => '');
  const code = body.match(/<Code>([A-Za-z0-9.]{1,64})<\/Code>/)?.[1];
  const status = response.status;
  if (status === 403 || code === 'InvalidAccessKeyId' || code === 'SignatureDoesNotMatch' || code === 'AccessDenied') {
    return new S3StoreError('auth', `The bucket refused the key${code ? ` (${code})` : ''}. Check the key, and that it may read, write and delete in this bucket.`, status);
  }
  if (code === 'NoSuchBucket') return new S3StoreError('no-bucket', 'There is no bucket with this name at this S3 API address.', status);
  if (status === 404) return new S3StoreError('missing', `The bucket has no file ${key}.`, status);
  return new S3StoreError('server', `The bucket answered ${status}${code ? ` (${code})` : ''}.`, status);
}

/** Where a key lives: path style "https://host/bucket/key", or virtual-hosted "https://bucket.host/key". */
export function locateKey(place: Pick<S3Place, 'endpoint' | 'bucket' | 'addressing'>, key: string): { url: string; host: string; path: string } {
  const endpoint = new URL(place.endpoint);
  if (place.addressing === 'virtual') {
    const host = `${place.bucket}.${endpoint.host}`;
    const path = `/${key.split('/').map(encodeS3Segment).join('/')}`;
    return { url: `${endpoint.protocol}//${host}${path}`, host, path };
  }
  const path = encodeS3Path(place.bucket, key);
  return { url: `${endpoint.origin}${path}`, host: endpoint.host, path };
}

async function send(
  session: S3Session,
  method: 'GET' | 'HEAD' | 'PUT' | 'DELETE',
  key: string,
  options: { headers?: Record<string, string>; body?: BodyInit; payloadHash?: string } = {}
): Promise<Response> {
  const { url, host, path } = locateKey(session.place, key);
  const headers = await signS3Request(
    { method, host, path, headers: options.headers, payloadHash: options.payloadHash ?? EMPTY_PAYLOAD_SHA256, region: session.place.region },
    session.credentials,
    session.now?.()
  );
  try {
    return await (session.fetchFn ?? fetch)(url, {
      method,
      headers,
      body: options.body,
      cache: 'no-store',
      // No cookies, no Referer, and never follow a redirect with a signed request.
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
  } catch {
    throw new S3StoreError('network', NETWORK_HINT);
  }
}

/** Write one file. Text is signed with its hash; a song or an image is sent as UNSIGNED-PAYLOAD (TLS covers it). */
export async function putFile(
  session: S3Session,
  key: string,
  body: Blob | string,
  contentType: string,
  cacheControl: string,
  publicAcl = false
): Promise<{ etag: string | null }> {
  const headers: Record<string, string> = { 'content-type': contentType, 'cache-control': cacheControl };
  if (publicAcl) headers['x-amz-acl'] = 'public-read';
  const payloadHash = typeof body === 'string' ? await sha256HexOfString(body) : 'UNSIGNED-PAYLOAD';
  const response = await send(session, 'PUT', key, { headers, body, payloadHash });
  if (!response.ok) throw await failure(response, key);
  return { etag: response.headers.get('etag') };
}

/** Read one file through the S3 API, or null when it is not there. */
export async function getFile(session: S3Session, key: string): Promise<{ blob: Blob; contentType: string; cacheControl: string } | null> {
  const response = await send(session, 'GET', key);
  if (response.status === 404) {
    const error = await failure(response, key);
    if (error.kind === 'missing') return null;
    throw error;
  }
  if (!response.ok) throw await failure(response, key);
  return {
    blob: await response.blob(),
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    cacheControl: response.headers.get('cache-control') ?? MEDIA_CACHE_CONTROL,
  };
}

export async function getText(session: S3Session, key: string): Promise<string | null> {
  const file = await getFile(session, key);
  return file ? file.blob.text() : null;
}

/** Remove one file. A file that is not there counts as removed. */
export async function deleteFile(session: S3Session, key: string): Promise<void> {
  const response = await send(session, 'DELETE', key);
  if (!response.ok && response.status !== 404) throw await failure(response, key);
}

/** Copy one file inside the bucket (read, then write), keeping its type and cache time. */
export async function copyFile(session: S3Session, fromKey: string, toKey: string, publicAcl = false): Promise<void> {
  const file = await getFile(session, fromKey);
  if (!file) throw new S3StoreError('missing', `The bucket has no file ${fromKey} to copy.`, 404);
  await putFile(session, toKey, file.blob, file.contentType, file.cacheControl, publicAcl);
}

export type ConnectionStep = 'write' | 'public-read' | 'delete';

/**
 * Prove the key and the addresses before anything else: write a small file,
 * read it back from the public address, then remove it.
 */
export async function checkConnection(
  session: S3Session,
  checkKey: string,
  publicCheckUrl: string,
  publicAcl = false
): Promise<{ ok: true } | { ok: false; step: ConnectionStep; message: string }> {
  const marker = `MSP file host check ${crypto.randomUUID()}`;
  try {
    await putFile(session, checkKey, marker, 'text/plain; charset=utf-8', 'no-store', publicAcl);
  } catch (error) {
    return { ok: false, step: 'write', message: error instanceof Error ? error.message : String(error) };
  }
  // The check file never stays behind, also when the public read fails.
  const cleanUp = () => deleteFile(session, checkKey).catch(() => undefined);
  try {
    const response = await (session.fetchFn ?? fetch)(publicCheckUrl, { cache: 'no-store', credentials: 'omit' });
    const text = response.ok ? await response.text() : '';
    if (text !== marker) {
      await cleanUp();
      return {
        ok: false,
        step: 'public-read',
        message: response.ok
          ? 'The public address serves another file. Check that it is the address of this bucket and folder.'
          : `The public address answered ${response.status}. Check that the bucket is public at this address.`,
      };
    }
  } catch {
    await cleanUp();
    return { ok: false, step: 'public-read', message: 'The public address did not answer the browser. Check the address, and the CORS rule on the bucket.' };
  }
  try {
    await deleteFile(session, checkKey);
  } catch (error) {
    return { ok: false, step: 'delete', message: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true };
}
