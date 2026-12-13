// Uploads to an artist's own bucket, straight from the browser. Every write
// is a SigV4-signed request to the bucket's S3 API address and nowhere else;
// MSP's server never sees the key, the files or the requests.
//
// Order, every time: media first, the feed last. A podcast app that reads the
// feed mid-upload never finds a file the feed names but the bucket lacks.
//
// Overwrites:
// - Media names carry a content code (bucketFiles.ts), so a name that exists
//   holds the same bytes. A public HEAD with the same size, or a 412 to a PUT
//   with `If-None-Match: *`, both mean "already there".
// - The feed keeps one address and is the only file MSP replaces. The first
//   write sends `If-None-Match: *`; later writes send `If-Match` with the ETag
//   of MSP's last write. A 412 means someone else wrote that address: MSP
//   reads the feed there and asks before it replaces it, and refuses when it
//   is a different feed (another podcast:guid).
// - Not every S3-compatible host honours those headers. The connection check
//   (checkConnection) tries both once; a host that ignores or refuses them gets
//   `conditionalWrites: false`, and MSP then reads the feed before it writes
//   it. That read-then-write can lose a race with another tool writing in the
//   same second, which the conditional write would have caught.
import { EMPTY_PAYLOAD_SHA256, encodeS3Path, encodeS3Segment, sha256HexOfString, signS3Request } from './s3Sign';
import type { S3Credentials } from './s3Sign';
import { publicUrlFor } from './bucketHost';
import type { BucketTarget } from './bucketHost';

export const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const FEED_CACHE_CONTROL = 'public, max-age=60';
export const FEED_CONTENT_TYPE = 'application/rss+xml; charset=utf-8';
export const CONNECTION_CHECK_KEY = 'msp-connection-check.txt';

export interface UploadContext {
  target: BucketTarget;
  credentials: S3Credentials;
  fetchFn?: typeof fetch;
  now?: () => Date;
}

/** A failure the panel can show as it is. Never carries a key, a header or a response body. */
export class BucketError extends Error {
  readonly kind: 'network' | 'auth' | 'no-bucket' | 'refused' | 'server';
  readonly status?: number;
  readonly code?: string;
  constructor(kind: BucketError['kind'], message: string, status?: number, code?: string) {
    super(message);
    this.name = 'BucketError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

const NETWORK_HINT =
  'The bucket did not answer the browser. Check the S3 API address and the CORS policy on the bucket (it must allow PUT and the signing headers).';

/** The <Code> of an S3 error body: a fixed word such as AccessDenied. Nothing else is read from it. */
function errorCode(body: string): string | undefined {
  const code = body.match(/<Code>([A-Za-z0-9.]{1,64})<\/Code>/)?.[1];
  return code;
}

async function failure(response: Response): Promise<BucketError> {
  const code = errorCode(await response.text().catch(() => ''));
  const status = response.status;
  if (status === 403 || code === 'InvalidAccessKeyId' || code === 'SignatureDoesNotMatch' || code === 'AccessDenied') {
    return new BucketError(
      'auth',
      `The bucket refused the key${code ? ` (${code})` : ''}. Check the Access Key ID and the Secret Access Key, and that the key may read and write objects in this bucket.`,
      status,
      code
    );
  }
  if (status === 404 && code === 'NoSuchBucket') {
    return new BucketError('no-bucket', 'There is no bucket with this name at this S3 API address.', status, code);
  }
  return new BucketError('server', `The bucket answered ${status}${code ? ` (${code})` : ''}.`, status, code);
}

/** Where a key lives: "https://host/bucket/key" (path style) or "https://bucket.host/key" (virtual-hosted style). */
export function locate(target: Pick<BucketTarget, 'endpoint' | 'bucket' | 'addressing'>, key: string): { url: string; host: string; path: string } {
  const endpoint = new URL(target.endpoint);
  if (target.addressing === 'virtual') {
    const host = `${target.bucket}.${endpoint.host}`;
    const path = `/${key.split('/').map(encodeS3Segment).join('/')}`;
    return { url: `${endpoint.protocol}//${host}${path}`, host, path };
  }
  const path = encodeS3Path(target.bucket, key);
  return { url: `${endpoint.origin}${path}`, host: endpoint.host, path };
}

/** False only when the connection check found that the host ignores or refuses If-None-Match / If-Match. */
function usesConditionalWrites(target: BucketTarget): boolean {
  return target.conditionalWrites !== false;
}

/** One signed request to the bucket. Throws BucketError('network') when the browser gets no answer (often CORS). */
async function s3Fetch(
  ctx: UploadContext,
  method: 'PUT' | 'HEAD' | 'GET',
  key: string,
  options: { headers?: Record<string, string>; body?: BodyInit; payloadHash?: string } = {}
): Promise<Response> {
  const { url, host, path } = locate(ctx.target, key);
  const headers = await signS3Request(
    {
      method,
      host,
      path,
      headers: options.headers,
      payloadHash: options.payloadHash ?? EMPTY_PAYLOAD_SHA256,
      region: ctx.target.region,
    },
    ctx.credentials,
    ctx.now?.()
  );
  try {
    return await (ctx.fetchFn ?? fetch)(url, {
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
    throw new BucketError('network', NETWORK_HINT);
  }
}

export interface PutResult {
  status: 'written' | 'exists';
  etag: string | null;
}

/** PUT one object. A 412 to a conditional write is "exists", not an error. */
export async function putObject(
  ctx: UploadContext,
  key: string,
  body: Blob | string,
  options: { contentType: string; cacheControl: string; payloadHash: string; ifNoneMatch?: boolean; ifMatch?: string; probe?: boolean }
): Promise<PutResult> {
  const headers: Record<string, string> = {
    'content-type': options.contentType,
    'cache-control': options.cacheControl,
  };
  // Hosts that make files public one by one (an ACL per object) get it on every write.
  if (ctx.target.publicAcl) headers['x-amz-acl'] = 'public-read';
  // `probe` sends the condition even before the host is known to honour it (checkConnection).
  if (options.probe || usesConditionalWrites(ctx.target)) {
    if (options.ifMatch) headers['if-match'] = options.ifMatch;
    else if (options.ifNoneMatch) headers['if-none-match'] = '*';
  }
  const response = await s3Fetch(ctx, 'PUT', key, { headers, body, payloadHash: options.payloadHash });
  if (response.status === 412) return { status: 'exists', etag: null };
  if (!response.ok) throw await failure(response);
  return { status: 'written', etag: response.headers.get('etag') };
}

export interface ObjectInfo {
  exists: boolean;
  etag: string | null;
  size: number | null;
  lastModified: string | null;
}

export async function headObject(ctx: UploadContext, key: string): Promise<ObjectInfo> {
  const response = await s3Fetch(ctx, 'HEAD', key);
  if (response.status === 404) return { exists: false, etag: null, size: null, lastModified: null };
  if (!response.ok) throw await failure(response);
  const length = response.headers.get('content-length');
  return {
    exists: true,
    etag: response.headers.get('etag'),
    size: length ? Number(length) : null,
    lastModified: response.headers.get('last-modified'),
  };
}

/** Read a small object (a feed) with a signed GET. Refuses more than `maxBytes`. */
export async function getObjectText(ctx: UploadContext, key: string, maxBytes = 5 * 1024 * 1024): Promise<{ text: string; etag: string | null; lastModified: string | null } | null> {
  const response = await s3Fetch(ctx, 'GET', key);
  if (response.status === 404) return null;
  if (!response.ok) throw await failure(response);
  const length = Number(response.headers.get('content-length') ?? '0');
  if (length > maxBytes) throw new BucketError('refused', 'The file at the feed address is too large to be a feed.');
  const text = await response.text();
  if (text.length > maxBytes) throw new BucketError('refused', 'The file at the feed address is too large to be a feed.');
  return { text, etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') };
}

/** The <podcast:guid> of a feed, or null. */
export function feedGuidOf(xml: string): string | null {
  return xml.match(/<podcast:guid>\s*([^<\s]+)\s*<\/podcast:guid>/)?.[1] ?? null;
}

export interface MediaItem {
  key: string;
  file: Blob;
  sha256: string;
  contentType: string;
}

export type MediaOutcome = 'uploaded' | 'skipped';

/**
 * Upload media in order. A file whose public address already answers with the
 * same size is skipped without sending it again.
 */
export async function uploadMedia(
  ctx: UploadContext,
  items: MediaItem[],
  onProgress?: (index: number, outcome: MediaOutcome | 'started') => void
): Promise<MediaOutcome[]> {
  const outcomes: MediaOutcome[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.(i, 'started');
    const live = await publicSize(ctx, publicUrlFor(ctx.target, item.key));
    let outcome: MediaOutcome;
    if (live === item.file.size) {
      outcome = 'skipped';
    } else {
      const result = await putObject(ctx, item.key, item.file, {
        contentType: item.contentType,
        cacheControl: MEDIA_CACHE_CONTROL,
        payloadHash: item.sha256,
        ifNoneMatch: true,
      });
      outcome = result.status === 'exists' ? 'skipped' : 'uploaded';
    }
    outcomes.push(outcome);
    onProgress?.(i, outcome);
  }
  return outcomes;
}

async function publicSize(ctx: UploadContext, url: string): Promise<number | null> {
  try {
    const response = await (ctx.fetchFn ?? fetch)(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) return null;
    const length = response.headers.get('content-length');
    return length ? Number(length) : null;
  } catch {
    return null;
  }
}

export type FeedWriteResult =
  | { status: 'written'; etag: string | null; sha256: string }
  | { status: 'conflict'; sameFeed: boolean; existingGuid: string | null; etag: string | null; lastModified: string | null };

/**
 * Write the feed last, at its one address.
 * - `lastEtag`: the ETag of MSP's own last write from this browser, or null.
 * - `replaceEtag`: the artist said yes to replacing what is there; the ETag
 *   came from the conflict answer, so a third write in between still stops it.
 * - `unconditional`: the artist said yes, but the bucket hides the ETag (its
 *   CORS policy does not expose it), so there is nothing to match. Last resort.
 */
export async function writeFeed(
  ctx: UploadContext,
  key: string,
  xml: string,
  guid: string,
  options: { lastEtag: string | null; replaceEtag?: string | null; unconditional?: boolean; retried?: boolean }
): Promise<FeedWriteResult> {
  const sha256 = await sha256HexOfString(xml);
  const ifMatch = options.replaceEtag ?? options.lastEtag ?? undefined;
  if (!options.unconditional && !usesConditionalWrites(ctx.target)) {
    // The host ignores the conditions, so check by reading first (see the top of this file).
    const existing = await getObjectText(ctx, key);
    if (existing && (!ifMatch || existing.etag !== ifMatch)) {
      const existingGuid = feedGuidOf(existing.text);
      return { status: 'conflict', sameFeed: existingGuid === guid, existingGuid, etag: existing.etag, lastModified: existing.lastModified };
    }
    const written = await putObject(ctx, key, xml, { contentType: FEED_CONTENT_TYPE, cacheControl: FEED_CACHE_CONTROL, payloadHash: sha256 });
    return { status: 'written', etag: written.etag, sha256 };
  }
  const result = await putObject(ctx, key, xml, {
    contentType: FEED_CONTENT_TYPE,
    cacheControl: FEED_CACHE_CONTROL,
    payloadHash: sha256,
    ...(options.unconditional ? {} : ifMatch ? { ifMatch } : { ifNoneMatch: true }),
  });
  if (result.status === 'written') return { status: 'written', etag: result.etag, sha256 };

  const existing = await getObjectText(ctx, key);
  if (!existing) {
    // Deleted between the PUT and the GET: one more conditional write settles it.
    // Only one: a host that keeps answering 412 and then 404 would loop on billed requests.
    if (options.retried) throw new BucketError('server', 'The storage host answered "changed" and then "not found" for the feed. Try again in a minute.');
    return writeFeed(ctx, key, xml, guid, { lastEtag: null, retried: true });
  }
  const existingGuid = feedGuidOf(existing.text);
  return {
    status: 'conflict',
    sameFeed: existingGuid === guid,
    existingGuid,
    etag: existing.etag,
    lastModified: existing.lastModified,
  };
}

export type ConnectionCheck =
  | { ok: true; etagVisible: boolean; conditionalWrites: boolean }
  | { ok: false; step: 'write' | 'read'; message: string };

/**
 * Does the host honour If-None-Match: * and If-Match on PUT? Both are tried on
 * the check file, which holds `token` already: a second create must answer 412,
 * and so must a replace with an ETag that cannot match. A host that writes
 * anyway (it ignored the header), refuses the header (an error such as 501
 * NotImplemented), or whose CORS rule blocks it, gets false. Either probe that
 * goes through rewrites the same bytes, so nothing changes in the bucket.
 */
async function probeConditionalWrites(ctx: UploadContext, token: string): Promise<boolean> {
  const options = { contentType: 'text/plain; charset=utf-8', cacheControl: 'no-store', payloadHash: await sha256HexOfString(token), probe: true };
  try {
    const create = await putObject(ctx, CONNECTION_CHECK_KEY, token, { ...options, ifNoneMatch: true });
    if (create.status !== 'exists') return false;
    const replace = await putObject(ctx, CONNECTION_CHECK_KEY, token, { ...options, ifMatch: '"00000000000000000000000000000000"' });
    return replace.status === 'exists';
  } catch {
    return false;
  }
}

/**
 * Prove the whole path once, before the keys are saved: a signed PUT of a tiny
 * file, then a plain read of it at the public address. This catches a wrong
 * key, a missing CORS rule, a public address of another bucket, and a public
 * address that is off.
 */
export async function checkConnection(ctx: UploadContext, publicFetch: typeof fetch = ctx.fetchFn ?? fetch): Promise<ConnectionCheck> {
  const token = `msp-check-${crypto.randomUUID()}`;
  let etagVisible = false;
  try {
    const put = await putObject(ctx, CONNECTION_CHECK_KEY, token, {
      contentType: 'text/plain; charset=utf-8',
      cacheControl: 'no-store',
      payloadHash: await sha256HexOfString(token),
    });
    etagVisible = !!put.etag;
  } catch (error) {
    return { ok: false, step: 'write', message: error instanceof BucketError ? error.message : NETWORK_HINT };
  }
  const conditionalWrites = await probeConditionalWrites(ctx, token);

  const url = `${publicUrlFor(ctx.target, CONNECTION_CHECK_KEY)}?msp-check=${crypto.randomUUID()}`;
  let response: Response;
  try {
    response = await publicFetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    return {
      ok: false,
      step: 'read',
      message: 'The key works, but the public address did not answer the browser. Check the public address, and that the CORS policy allows GET from every origin.',
    };
  }
  if (response.status === 404) {
    return {
      ok: false,
      step: 'read',
      message: 'The key works, but the public address does not serve this bucket. Check that the Public Development URL is on, or that your custom domain is Active and points at this bucket.',
    };
  }
  if (!response.ok) {
    return { ok: false, step: 'read', message: `The key works, but the public address answered ${response.status}.` };
  }
  const text = await response.text();
  if (text.trim() !== token) {
    return { ok: false, step: 'read', message: 'The key works, but the public address serves a different bucket.' };
  }
  return { ok: true, etagVisible, conditionalWrites };
}

export type FeedCheck = 'same' | 'different' | 'missing' | 'unreachable';

/** Read the feed at its public address, past caches, and compare it with what MSP wrote. */
export async function checkPublicFeed(feedUrl: string, expectedXml: string, fetchFn: typeof fetch = fetch): Promise<FeedCheck> {
  try {
    const response = await fetchFn(`${feedUrl}?msp-check=${crypto.randomUUID()}`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (response.status === 404) return 'missing';
    if (!response.ok) return 'unreachable';
    const text = await response.text();
    return text.replace(/\r/g, '') === expectedXml.replace(/\r/g, '') ? 'same' : 'different';
  } catch {
    return 'unreachable';
  }
}

/** HEAD a media file at its public address: true when it answers 200 with the expected size. */
export async function checkPublicMedia(url: string, size: number, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchFn(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    return response.ok && Number(response.headers.get('content-length')) === size;
  } catch {
    return false;
  }
}
