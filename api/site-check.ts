import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resolver } from 'node:dns/promises';
import { applyCors } from './_utils/cors.js';
import { checkRateLimit } from './_utils/rateLimiter.js';
import { readCapped, safeFetchFollow } from './_utils/safeFetch.js';
import { getClientIp, isPrivateHost } from './_utils/urlSafety.js';
import { USER_AGENT } from './_utils/userAgent.js';

/**
 * What is this website made with? For "Add your songs" (/add): an artist often does
 * not know if their website can hold a folder of files, and a website builder cannot.
 *
 * GET /api/site-check?site=<host name>
 * → 200 { answers: boolean, builder: string | null, cloudflare: boolean }
 *
 * `builder` is one of the names in BUILDERS, `cloudflare` says that Cloudflare runs the
 * DNS of the name. It fetches any public host the user gives, and may because nothing it
 * reads reaches the caller: DO NOT return content, a header, a status or an address.
 * A refused host (private, no DNS) looks the same as one that does not answer.
 */

const RATE_LIMIT = { limit: 60, windowMs: 3600_000 };
const RATE_LIMIT_PREFIX = 'site-check:';

/** Under Vercel's default function budget: two addresses are tried at the same time. */
const TIMEOUT_MS = 7_000;
const DNS_OPTIONS = { timeout: 2_000, tries: 1 };
/** A builder's mark stands in the head of the page or soon after it. */
const MAX_BYTES = 300_000;

const HOST = /^(?=.{4,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export interface SiteCheck {
  answers: boolean;
  builder: string | null;
  cloudflare: boolean;
}

interface Seen {
  host: string;
  headers: Headers;
  html: string;
}

/**
 * Marks seen on real sites, 2026-12-24. A page can show a song or a shop of another service, so a mark
 * in the page counts only where the builder's own pages always have it and a player of it does not.
 */
const BUILDERS: [name: string, isMadeWith: (seen: Seen) => boolean][] = [
  ['Bandcamp', ({ host }) => /(^|\.)bandcamp\.com$/.test(host)],
  ['Wix', ({ host, headers, html }) => /(^|\.)(wixsite|wixstudio)\.com$/.test(host) || headers.has('x-wix-request-id') || /content="Wix\.com Website Builder/i.test(html)],
  ['Squarespace', ({ host, headers, html }) => /(^|\.)squarespace\.com$/.test(host) || /^squarespace$/i.test(headers.get('server') ?? '') || html.includes('<!-- This is Squarespace. -->')],
  ['Shopify', ({ host, headers }) => /(^|\.)myshopify\.com$/.test(host) || /^shopify$/i.test(headers.get('powered-by') ?? '') || headers.has('x-shopid')],
  ['Bandzoogle', ({ html }) => /bndzgl\.com/.test(html) && /zoogletools/.test(html)],
  ['Weebly', ({ host, headers, html }) => /(^|\.)weebly\.com$/.test(host) || /\.weebly\.net$/.test(headers.get('x-host') ?? '') || /cdn\d*\.editmysite\.com/.test(html)],
  ['GoDaddy Website Builder', ({ html }) => /content="[^"]*Go Daddy Website Builder/i.test(html)]
];

/** Where the DNS of a name leads to a builder, whatever the page says. */
const BUILDER_NAMES: [name: string, target: RegExp][] = [
  ['Bandcamp', /^dom\.bandcamp\.com$/],
  ['Wix', /\.wixdns\.net$/],
  ['Squarespace', /^ext-(cust|sq)\.squarespace\.com$/],
  ['Shopify', /^shops\.myshopify\.com$/]
];

export function readBuilder(seen: Seen): string | null {
  return BUILDERS.find(([, isMadeWith]) => isMadeWith(seen))?.[0] ?? null;
}

async function look(host: string, signal: AbortSignal): Promise<{ answers: boolean; builder: string | null }> {
  try {
    const result = await safeFetchFollow(`https://${host}/`, { signal, headers: { Accept: 'text/html', 'User-Agent': USER_AGENT } });
    if (!result.ok) return { answers: false, builder: null };
    const { response, finalUrl } = result;
    const { text } = await readCapped(response, MAX_BYTES);
    return { answers: true, builder: readBuilder({ host: new URL(finalUrl).hostname, headers: response.headers, html: text }) };
  } catch {
    return { answers: false, builder: null };
  }
}

/** Does Cloudflare run the DNS of this name? The name servers stand at the registered name, so look upward. */
async function onCloudflare(host: string, dns: Resolver): Promise<boolean> {
  const labels = host.split('.');
  for (let i = 0; i <= labels.length - 2; i += 1) {
    const servers = await dns.resolveNs(labels.slice(i).join('.')).catch(() => []);
    if (servers.length > 0) return servers.every(server => /\.ns\.cloudflare\.com$/i.test(server));
  }
  return false;
}

async function namedBuilder(host: string, dns: Resolver): Promise<string | null> {
  const targets = await dns.resolveCname(host).catch(() => []);
  return BUILDER_NAMES.find(([, target]) => targets.some(name => target.test(name.toLowerCase())))?.[0] ?? null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, { methods: 'GET, OPTIONS' })) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { site } = req.query as { site?: string };
  const host = typeof site === 'string' ? site.trim().toLowerCase() : '';
  if (!HOST.test(host) || isPrivateHost(host)) {
    return res.status(400).json({ error: 'Invalid host name' });
  }

  const rate = checkRateLimit(`${RATE_LIMIT_PREFIX}${getClientIp(req)}`, RATE_LIMIT);
  if (!rate.allowed) {
    res.setHeader('Retry-After', Math.ceil(rate.retryAfterMs / 1000));
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }

  res.setHeader('Cache-Control', 'no-store');

  // Some sites answer only with www, or only without it.
  const bare = host.replace(/^www\./, '');
  const hosts = host === bare && bare.split('.').length > 2 ? [host] : [bare, `www.${bare}`];
  const dns = new Resolver(DNS_OPTIONS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const [cloudflare, names, pages] = await Promise.all([
      onCloudflare(bare, dns),
      Promise.all(hosts.map(name => namedBuilder(name, dns))),
      Promise.all(hosts.map(name => look(name, controller.signal)))
    ]);
    const builder = names.find(Boolean) ?? pages.find(page => page.builder)?.builder ?? null;
    const result: SiteCheck = { answers: builder !== null || pages.some(page => page.answers), builder, cloudflare };
    return res.status(200).json(result);
  } catch {
    return res.status(200).json({ answers: false, builder: null, cloudflare: false } satisfies SiteCheck);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
