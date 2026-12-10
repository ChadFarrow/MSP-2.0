// Where an artist's bucket is: the S3 API address MSP writes to, and the
// public address podcast apps read from. They are two different hosts on
// Cloudflare R2 (`<account>.r2.cloudflarestorage.com` and `pub-….r2.dev` or a
// custom domain), and mixing them up is the usual first mistake, so both are
// checked here.
//
// Production accepts only R2's own S3 hosts for the write address, so a signed
// request can go nowhere else. A development build (`npm run dev`) also
// accepts http://127.0.0.1 and http://localhost, for the local S3 server the
// tests use.

export interface BucketTarget {
  provider: 'r2';
  /** "https://<account>.r2.cloudflarestorage.com" (no trailing slash). */
  endpoint: string;
  bucket: string;
  /** SigV4 region: R2 is always "auto". */
  region: string;
  /** Where apps read the files: ends with "/". */
  publicBaseUrl: string;
}

export const R2_HOST = /^[0-9a-f]{32}(?:\.[a-z]+)?\.r2\.cloudflarestorage\.com$/;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** Cloudflare's bucket name rule: 3 to 63 of a-z 0-9 -, no dash at either end. */
export function isValidBucketName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name);
}

function isLocalTestUrl(url: URL, allowLocal: boolean): boolean {
  return allowLocal && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
}

export type ParsedEndpoint =
  | { ok: true; endpoint: string; bucket: string | null }
  | { ok: false; error: string };

/**
 * Read the "S3 API" address from the bucket's Settings page, with or without
 * the bucket name at the end.
 */
export function parseS3ApiUrl(input: string, allowLocal: boolean): ParsedEndpoint {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, error: 'Paste the S3 API address from your bucket\'s Settings page. It starts with https://.' };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, error: 'The S3 API address has no user name, ? or # part. Paste it as Cloudflare shows it.' };
  }
  const local = isLocalTestUrl(url, allowLocal);
  if (!local) {
    if (url.protocol !== 'https:') return { ok: false, error: 'The S3 API address must start with https://.' };
    if (!R2_HOST.test(url.hostname) || url.port) {
      return {
        ok: false,
        error: 'This is not a Cloudflare R2 S3 API address. It looks like https://<account id>.r2.cloudflarestorage.com/<bucket>.',
      };
    }
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length > 1) return { ok: false, error: 'Paste the S3 API address with only the bucket name after the host.' };
  const bucket = parts[0] ?? null;
  if (bucket !== null && !isValidBucketName(bucket)) return { ok: false, error: `"${bucket}" is not a valid bucket name.` };
  return { ok: true, endpoint: url.origin, bucket };
}

export type ParsedPublicUrl =
  | { ok: true; baseUrl: string; isDevUrl: boolean }
  | { ok: false; error: string };

/**
 * Read the bucket's public address: its r2.dev Public Development URL or a
 * custom domain. r2.dev is accepted (it is what a first test uses) but marked,
 * so the panel can say it is for tests only.
 */
export function parsePublicBaseUrl(input: string, allowLocal: boolean): ParsedPublicUrl {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, error: 'Paste the public address of your bucket. It starts with https://.' };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, error: 'The public address has no user name, ? or # part.' };
  }
  if (!isLocalTestUrl(url, allowLocal) && url.protocol !== 'https:') {
    return { ok: false, error: 'The public address must start with https://.' };
  }
  if (url.hostname.endsWith('.r2.cloudflarestorage.com')) {
    return {
      ok: false,
      error: 'This is the S3 API address, which needs a key to read. Use the Public Development URL (r2.dev) or your custom domain.',
    };
  }
  const path = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  return { ok: true, baseUrl: `${url.origin}${path}`, isDevUrl: url.hostname.endsWith('.r2.dev') };
}

export function isR2DevUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.endsWith('.r2.dev');
  } catch {
    return false;
  }
}

/** The bucket key of an album's feed: "<slug>.xml", next to its folder (docs/hosting/cloudflare-r2.md, step 7). */
export function feedKey(slug: string): string {
  return `${slug}.xml`;
}

/** The bucket key of a media file in an album's folder. */
export function mediaKey(slug: string, fileName: string): string {
  return `${slug}/${fileName}`;
}

/** The public URL of a bucket key. Keys MSP writes hold only a-z 0-9 . - /, so they need no encoding; each segment is encoded anyway. */
export function publicUrlFor(target: Pick<BucketTarget, 'publicBaseUrl'>, key: string): string {
  return target.publicBaseUrl + key.split('/').map(encodeURIComponent).join('/');
}

/**
 * The CORS policy for a bucket MSP uploads to, in the dashboard's JSON shape.
 * One rule for every origin: reading must work from any web player, and a
 * write still needs a request signed with the artist's key, which CORS does
 * not replace. One rule also means the answer never depends on how R2 orders
 * rules, and a response a CDN cached always carries "*", never one site.
 * It is the hosting guide's read-only policy plus PUT and the signing headers.
 */
export const BUCKET_CORS_POLICY = [
  {
    AllowedOrigins: ['*'],
    AllowedMethods: ['GET', 'HEAD', 'PUT'],
    AllowedHeaders: [
      'range',
      'authorization',
      'x-amz-date',
      'x-amz-content-sha256',
      'content-type',
      'cache-control',
      'if-match',
      'if-none-match',
    ],
    ExposeHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified'],
    MaxAgeSeconds: 86400,
  },
];

export const BUCKET_CORS_JSON = JSON.stringify(BUCKET_CORS_POLICY, null, 2);
