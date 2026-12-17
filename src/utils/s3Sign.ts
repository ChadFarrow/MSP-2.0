// AWS Signature Version 4 for S3-type storage (Cloudflare R2 first), signed in
// the browser with WebCrypto. No dependency: the whole signer is below, and
// s3Sign.test.ts checks it against the two S3 examples in AWS's own docs.
//
// The secret never sits in a string after unlock: importS3Secret() turns
// "AWS4" + secret into a non-extractable HMAC CryptoKey, and every signature
// derives from that key. This does not stop a script running in the page from
// signing while the key is unlocked (see docs/claude/bucket-upload.md); it only
// keeps the raw secret out of memory dumps, React state and error messages.
//
// Requests carry the signature in the Authorization header, never in the URL,
// so a URL that ends up in a log or an error message holds no credential.

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');
}

async function hmacKey(raw: BufferSource): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function hmac(key: CryptoKey, data: string): Promise<ArrayBuffer> {
  return crypto.subtle.sign('HMAC', key, encoder.encode(data));
}

export async function sha256HexOfString(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

/** SHA-256 of an empty body, the payload hash of a HEAD or a GET. */
export const EMPTY_PAYLOAD_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export interface S3Credentials {
  accessKeyId: string;
  /** HMAC-SHA256 key of "AWS4" + the secret access key, made by importS3Secret(). */
  secretKey: CryptoKey;
}

/** Turn a secret access key into the non-extractable root signing key. */
export async function importS3Secret(secretAccessKey: string): Promise<CryptoKey> {
  return hmacKey(encoder.encode(`AWS4${secretAccessKey}`));
}

/**
 * Percent-encode one path segment the way SigV4 wants it: every byte except
 * the unreserved characters A-Z a-z 0-9 - . _ ~ . encodeURIComponent leaves
 * ! ' ( ) * alone, so those are encoded by hand.
 */
export function encodeS3Segment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** "/bucket/a/b.mp3" with each segment encoded; the same string goes in the URL and the canonical request. */
export function encodeS3Path(bucket: string, key: string): string {
  return `/${[bucket, ...key.split('/')].map(encodeS3Segment).join('/')}`;
}

function amzDates(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

export interface S3RequestToSign {
  method: string;
  /** Host header as the browser will send it: "host" or "host:port" for a non-default port. */
  host: string;
  /** Already encoded with encodeS3Path() (or "/" for the bucket list). */
  path: string;
  /** Extra headers to send and sign (content-type, cache-control, if-none-match, range…). */
  headers?: Record<string, string>;
  /** Hex SHA-256 of the body, or "UNSIGNED-PAYLOAD". */
  payloadHash: string;
  region: string;
}

/**
 * Sign one S3 request. Returns every header to send, Authorization included.
 * The browser sets Host itself from the URL, so `host` is signed but not
 * returned.
 */
export async function signS3Request(
  request: S3RequestToSign,
  credentials: S3Credentials,
  now: Date = new Date()
): Promise<Record<string, string>> {
  const { amzDate, dateStamp } = amzDates(now);
  const service = 's3';
  const send: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    send[name.toLowerCase()] = value;
  }
  send['x-amz-date'] = amzDate;
  send['x-amz-content-sha256'] = request.payloadHash;

  const signed: Record<string, string> = { ...send, host: request.host };
  const names = Object.keys(signed).sort();
  const canonicalHeaders = names
    .map(name => `${name}:${signed[name].trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const signedHeaders = names.join(';');

  const canonicalRequest = [
    request.method.toUpperCase(),
    request.path,
    '', // no query string: MSP never signs one
    canonicalHeaders,
    signedHeaders,
    request.payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${request.region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256HexOfString(canonicalRequest)].join('\n');

  const kDate = await hmac(credentials.secretKey, dateStamp);
  const kRegion = await hmac(await hmacKey(kDate), request.region);
  const kService = await hmac(await hmacKey(kRegion), service);
  const kSigning = await hmac(await hmacKey(kService), 'aws4_request');
  const signature = toHex(await hmac(await hmacKey(kSigning), stringToSign));

  send.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return send;
}
