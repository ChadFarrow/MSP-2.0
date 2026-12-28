import type { VercelRequest, VercelResponse } from '@vercel/node';
import { DOMAIN, endToken, getToken, makeStorage, SCOPES, StorageError } from './_utils/cloudflare.js';
import { checkRateLimit } from './_utils/rateLimiter.js';
import { getClientIp } from './_utils/urlSafety.js';

/**
 * "Connect Cloudflare" on "Add your songs" (/add): the artist signs in at Cloudflare, and MSP makes the
 * storage in their account.
 *
 * GET  → 200 { clientId: string | null, scopes }. Null, when CLOUDFLARE_CLIENT_ID is not set: the page
 *        then does not offer it.
 * POST { code, verifier, redirect, artist, domain?, open? } → 200 { site, key, known } | 422 { problem }
 *
 * The token of the sign-in lives in this one request. DO NOT return it, log it or store it: it reaches
 * all storage and programs of that account. The browser gets only the key for the one bucket.
 * There are no CORS headers on purpose: only MSP's own page may call this.
 */

const RATE_LIMIT = { limit: 20, windowMs: 3600_000 };
const RATE_LIMIT_PREFIX = 'storage-connect:';

/** Preview branch only: the test client. It is no secret, and only its own test account can sign in with it. */
const PREVIEW_CLIENT_ID = '60d620e497e3ce1637535a605cf44827';

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const clientId = process.env.CLOUDFLARE_CLIENT_ID?.trim() || (process.env.VERCEL_ENV === 'preview' ? PREVIEW_CLIENT_ID : null);

  if (req.method === 'GET') {
    return res.status(200).json({ clientId, scopes: SCOPES });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!clientId) {
    return res.status(404).json({ error: 'Not set up' });
  }

  const { code, verifier, redirect, artist, domain = '', open } = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
  // Cloudflare itself compares `redirect` with the addresses of the client.
  if (!isText(code, 2000) || !isText(verifier, 128) || !/^[\w.~-]{43,128}$/.test(verifier) || !isText(redirect, 300) || typeof artist !== 'string' || artist.length > 300
    || typeof domain !== 'string' || (domain !== '' && !DOMAIN.test(domain))) {
    return res.status(400).json({ error: 'Invalid request' });
  }

  const rate = checkRateLimit(`${RATE_LIMIT_PREFIX}${getClientIp(req)}`, RATE_LIMIT);
  if (!rate.allowed) {
    res.setHeader('Retry-After', Math.ceil(rate.retryAfterMs / 1000));
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }

  let token: string | undefined;
  let status = 422;
  let answer: object = { problem: 'refused' };
  try {
    token = await getToken(clientId, { code, verifier, redirect });
    answer = await makeStorage(token, artist, domain, open === true);
    status = 200;
  } catch (error) {
    if (error instanceof StorageError) answer = { problem: error.problem };
    else console.error('storage-connect:', error instanceof Error ? error.message : 'failed');
  }
  // Before the answer: the function can stop as soon as that is sent.
  if (token) await endToken(clientId, token);
  return res.status(status).json(answer);
}
