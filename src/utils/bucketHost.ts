// Where an artist's bucket is: the S3 API address MSP writes to, and the
// public address podcast apps read from. On most hosts they are two different
// addresses (on Cloudflare R2: `<account>.r2.cloudflarestorage.com` and
// `pub-….r2.dev` or a custom domain), and mixing them up is the usual first
// mistake, so both are checked here, with the rules of the host the artist
// picked (bucketProviders.ts).
//
// A known host accepts only its own S3 addresses, so a typo can not send a
// signed request somewhere else. "Other S3-compatible storage" accepts any
// https address: the artist names their own host. Either way the secret never
// leaves the browser; only a signature does, and SigV4 signs the host, so a
// signature made for one host is refused by every other. A development build
// (`npm run dev`) also accepts http://127.0.0.1 and http://localhost, for the
// local S3 server the tests use.

import type { BucketProvider, ProviderId } from './bucketProviders';

export interface BucketTarget {
  /** The preset the artist picked (bucketProviders.ts); "custom" for any other S3-compatible host. */
  provider: ProviderId;
  /** The S3 API origin, e.g. "https://<account>.r2.cloudflarestorage.com" (no path, no trailing slash). */
  endpoint: string;
  bucket: string;
  /** SigV4 region: "auto" on R2, the region slug on most other hosts. */
  region: string;
  /** Where apps read the files: ends with "/". */
  publicBaseUrl: string;
  /** "path" (default): https://host/bucket/key. "virtual": https://bucket.host/key. */
  addressing?: 'path' | 'virtual';
  /** Send `x-amz-acl: public-read` with each write, for hosts that make files public one by one. */
  publicAcl?: boolean;
  /** Set by the connection check: false when the host ignores If-None-Match / If-Match. Missing means true. */
  conditionalWrites?: boolean;
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * The S3 bucket name rule: 3 to 63 of a-z 0-9 . -, starting and ending with a
 * letter or digit, no "..". A dot is refused for virtual-hosted addressing,
 * where it breaks the host's TLS certificate (bucket.with.dots.host).
 */
export function isValidBucketName(name: string, addressing: 'path' | 'virtual' = 'path'): boolean {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name) || name.includes('..')) return false;
  return addressing === 'path' || !name.includes('.');
}

function isLocalTestUrl(url: URL, allowLocal: boolean): boolean {
  return allowLocal && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
}

export type ParsedEndpoint =
  | { ok: true; endpoint: string; bucket: string | null; region: string | null }
  | { ok: false; error: string };

/**
 * Read the S3 address the artist pastes, with or without the bucket name, in
 * the form of the host they picked.
 */
export function parseS3ApiUrl(input: string, provider: BucketProvider, allowLocal: boolean): ParsedEndpoint {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, error: `Paste the S3 address. It starts with https://. ${provider.endpointWhere}` };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, error: 'The S3 address has no user name, ? or # part. Paste it as your host shows it.' };
  }
  let read: { endpoint: string; bucket: string | null; region: string | null } | null;
  if (isLocalTestUrl(url, allowLocal)) {
    const parts = url.pathname.split('/').filter(Boolean);
    read = parts.length > 1 ? null : { endpoint: url.origin, bucket: parts[0] ?? null, region: provider.defaultRegion };
  } else {
    if (url.protocol !== 'https:') return { ok: false, error: 'The S3 address must start with https://.' };
    // Only an address the artist types for their own host may name a port.
    if (url.port && provider.id !== 'custom' && provider.id !== 'minio') {
      return { ok: false, error: `This is not a ${provider.name} S3 address. It looks like ${provider.endpointExample}.` };
    }
    read = provider.readEndpoint(url);
    if (!read) {
      return {
        ok: false,
        error:
          url.pathname.split('/').filter(Boolean).length > 1
            ? 'Paste the S3 address with only the bucket name after the host.'
            : `This is not a ${provider.name} S3 address. It looks like ${provider.endpointExample}.`,
      };
    }
  }
  if (!read) return { ok: false, error: 'Paste the S3 address with only the bucket name after the host.' };
  if (read.bucket !== null && !isValidBucketName(read.bucket, provider.addressing)) {
    return { ok: false, error: `"${read.bucket}" is not a valid bucket name here.` };
  }
  return { ok: true, ...read };
}

export type ParsedPublicUrl =
  | { ok: true; baseUrl: string; isDevUrl: boolean }
  | { ok: false; error: string };

/**
 * Read the bucket's public address. A host's test-only address (R2's r2.dev)
 * is accepted, since a first test uses it, but marked, so the panel can say it
 * is not for a release.
 */
export function parsePublicBaseUrl(input: string, provider: BucketProvider, allowLocal: boolean): ParsedPublicUrl {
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
  if (provider.notPublicHost?.test(url.hostname)) {
    return {
      ok: false,
      error: `This is the S3 address, which needs a key to read. ${provider.publicWhere}`,
    };
  }
  const path = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  return { ok: true, baseUrl: `${url.origin}${path}`, isDevUrl: !!provider.testOnlyHost?.host.test(url.hostname) };
}

/** Why this public address is for tests only, or null. */
export function testOnlyReason(provider: BucketProvider, baseUrl: string): string | null {
  try {
    return provider.testOnlyHost?.host.test(new URL(baseUrl).hostname) ? provider.testOnlyHost.why : null;
  } catch {
    return null;
  }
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
 * It is the hosting guide's read-only policy plus PUT and the signing headers
 * (x-amz-acl for the hosts that make files public one by one).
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
      'x-amz-acl',
    ],
    ExposeHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified'],
    MaxAgeSeconds: 86400,
  },
];

export const BUCKET_CORS_JSON = JSON.stringify(BUCKET_CORS_POLICY, null, 2);

/**
 * The same rule in Google Cloud Storage's own CORS format (set with gcloud).
 * Google uses one list, responseHeader, for the headers a request may send and
 * the ones a response may show, so it holds both.
 */
export const GCS_CORS_POLICY = BUCKET_CORS_POLICY.map(rule => ({
  origin: rule.AllowedOrigins,
  method: rule.AllowedMethods,
  responseHeader: [...rule.AllowedHeaders, ...rule.ExposeHeaders],
  maxAgeSeconds: rule.MaxAgeSeconds,
}));

export const GCS_CORS_JSON = JSON.stringify(GCS_CORS_POLICY, null, 2);
