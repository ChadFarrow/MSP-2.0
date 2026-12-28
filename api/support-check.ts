import { Resolver } from 'node:dns/promises';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors } from './_utils/cors.js';
import { checkRateLimit } from './_utils/rateLimiter.js';
import { readCapped, safeFetchFollow, type SafeFetchResult } from './_utils/safeFetch.js';
import { getClientIp } from './_utils/urlSafety.js';
import { USER_AGENT } from './_utils/userAgent.js';

/**
 * Does the support link or the Lightning address of an artist exist? For "Add your songs"
 * (/add): a typo there is seen only when the money does not come.
 *
 * GET /api/support-check?url=<page>  or  ?address=<name@wallet.com>
 * → 200 { found: 'yes' | 'no' | 'unknown' }
 *
 * GET /api/support-check?domain=<yourband.com>  Is the domain at Cloudflare? A public DNS question, no fetch.
 * → 200 { found: 'yes' | 'no' | 'elsewhere' | 'unknown' }
 *
 * It fetches any public address the user gives, and may because nothing it reads reaches the
 * caller: DO NOT return content, a header, a status or an address. A private address looks the
 * same as a name that does not exist. For a Lightning address it asks the wallet service what
 * every wallet asks before a payment. It never asks for an invoice, and nothing is paid.
 */

const RATE_LIMIT = { limit: 120, windowMs: 3600_000 };
const RATE_LIMIT_PREFIX = 'support-check:';

/** Under Vercel's default function budget. */
const TIMEOUT_MS = 7_000;
/** An answer of a wallet service can hold a small picture. */
const MAX_BYTES = 500_000;

/** The name before the @ goes in a path, so only what LUD-16 allows, and the capitals that people type. */
const NAME = /^[a-z0-9._+-]{1,64}$/;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export type Found = 'yes' | 'no' | 'unknown';

/** A name that does not exist is a "no". A site that is down, slow or shy says nothing about the page. */
const fromFailure = (result: Extract<SafeFetchResult, { ok: false }>): Found => (result.kind === 'unsafe' && result.hop === 0 ? 'no' : 'unknown');

/** PayPal shows the same page for a name that nobody has (seen 2026-12-25). */
const SAYS_NOTHING = /(^|\.)(paypal\.com|paypal\.me)$/;
const SIGN_IN = /^\/(log-?in|sign-?in|sign-?up|register|join)(\/|$)/i;

export function readPage(asked: URL, status: number, final: URL): Found {
  if (status === 404 || status === 410) return 'no';
  if (status < 200 || status >= 300 || SAYS_NOTHING.test(final.hostname)) return 'unknown';
  // Bandcamp offers a free name for sale.
  if (final.hostname === 'bandcamp.com' && final.searchParams.has('new_domain')) return 'no';
  // Sent from a page to the front door or a sign-in: that is not the page.
  if (asked.pathname !== '/' && (final.pathname === '/' || SIGN_IN.test(final.pathname))) return 'unknown';
  return 'yes';
}

export function readWallet(status: number, text: string): Found {
  if (status === 404 || status === 410) return 'no';
  let answer: { status?: unknown; tag?: unknown; callback?: unknown } | null = null;
  try {
    answer = JSON.parse(text);
  } catch {
    // Coinos says it with a 500 and plain text (seen 2026-12-25).
    return /^user \S+ not found$/i.test(text.trim()) ? 'no' : 'unknown';
  }
  if (status < 200 || status >= 300 || !answer || typeof answer !== 'object') return 'unknown';
  if (typeof answer.status === 'string' && answer.status.toUpperCase() === 'ERROR') return 'no';
  return answer.tag === 'payRequest' && typeof answer.callback === 'string' ? 'yes' : 'unknown';
}

const AT_CLOUDFLARE = /\.(ns\.cloudflare\.com|foundationdns\.(com|net|org))$/i;

/**
 * Who has the domain? The artist can also type a name below it, such as music.yourband.com, so the names above count when
 * they are at Cloudflare. They do not turn a "no" into "elsewhere": above yourbnad.co.uk stands co.uk, which always exists.
 */
export async function readDomain(domain: string, servers: (name: string) => Promise<string[]>): Promise<Found | 'elsewhere'> {
  let first: Found | 'elsewhere' | undefined;
  for (let name = domain; name.includes('.'); name = name.slice(name.indexOf('.') + 1)) {
    let here: typeof first;
    try {
      here = (await servers(name)).some(server => AT_CLOUDFLARE.test(server)) ? 'yes' : 'elsewhere';
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code !== 'ENOTFOUND' && code !== 'ENODATA') return 'unknown';
      // ENODATA: the name exists, and somebody above it has the name servers.
      here = code === 'ENOTFOUND' ? 'no' : undefined;
    }
    if (here === 'yes') return 'yes';
    first ??= here;
  }
  return first ?? 'unknown';
}

/** The address to ask, or null when the question is not one. */
function readQuestion(query: VercelRequest['query']): { url: URL; wallet: boolean } | null {
  const { url: page, address } = query;
  if (typeof address === 'string' && page === undefined) {
    const [name, host, more] = address.trim().toLowerCase().split('@');
    if (more !== undefined || !NAME.test(name) || !HOST.test(host ?? '')) return null;
    return { url: new URL(`https://${host}/.well-known/lnurlp/${name}`), wallet: true };
  }
  if (typeof page !== 'string' || address !== undefined || page.length > 2_000) return null;
  try {
    const url = new URL(page.trim());
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? { url, wallet: false } : null;
  } catch {
    return null;
  }
}

async function look(url: URL, wallet: boolean, signal: AbortSignal): Promise<Found> {
  const result = await safeFetchFollow(url.toString(), { signal, headers: { Accept: wallet ? 'application/json' : 'text/html', 'User-Agent': USER_AGENT } });
  if (!result.ok) return fromFailure(result);
  const { response, finalUrl } = result;
  if (wallet) return readWallet(response.status, (await readCapped(response, MAX_BYTES)).text);
  await response.body?.cancel().catch(() => {});
  return readPage(url, response.status, new URL(finalUrl));
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, { methods: 'GET, OPTIONS' })) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { domain } = req.query;
  const question = domain === undefined ? readQuestion(req.query) : null;
  if (domain === undefined ? !question : typeof domain !== 'string' || !HOST.test(domain)) {
    return res.status(400).json({ error: 'Invalid address' });
  }

  const rate = checkRateLimit(`${RATE_LIMIT_PREFIX}${getClientIp(req)}`, RATE_LIMIT);
  if (!rate.allowed) {
    res.setHeader('Retry-After', Math.ceil(rate.retryAfterMs / 1000));
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }

  res.setHeader('Cache-Control', 'no-store');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    if (!question) {
      const resolver = new Resolver({ timeout: 2_000, tries: 2 });
      controller.signal.addEventListener('abort', () => resolver.cancel());
      return res.status(200).json({ found: await readDomain(domain as string, name => resolver.resolveNs(name)) });
    }
    return res.status(200).json({ found: await look(question.url, question.wallet, controller.signal) });
  } catch {
    return res.status(200).json({ found: 'unknown' satisfies Found });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
