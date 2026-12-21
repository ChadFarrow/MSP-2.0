// The requests that one call of a public endpoint with no key may send to other hosts.
//
// /api/v1/build-feed and /api/v1/published fetch addresses that anyone can name, so one
// small request must not turn into a scan of a host's ports or a flood of someone's site.
// Every request goes through safeFetchFollow (each hop is checked for a private address),
// and each hop, redirects included, also passes the limits here. Every failure looks the
// same to the caller of get(): null. docs/claude/build-feed-api.md, "Abuse".
import { checkRateLimit } from './rateLimiter.js';
import { safeFetchFollow } from './safeFetch.js';
import { USER_AGENT } from './userAgent.js';

export interface OutsideLimits {
  /** All requests of one call, redirects included. */
  maxRequests: number;
  /** All of them together, from the first one on. */
  totalMs: number;
  requestMs: number;
  atOnce: number;
}

/** Requests to one host in an hour, from one server instance, for all callers together. */
const PER_HOST = { limit: 600, windowMs: 3600_000 };
const MAX_REDIRECTS = 4;

export interface OutsideAnswer {
  response: Response;
  finalUrl: string;
  /** At most the first maxBytes of the body. */
  bytes: Uint8Array;
  /** True when the body goes on after them. */
  truncated: boolean;
}

async function readBytes(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), truncated: false };
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length <= maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.byteLength;
    }
  } finally {
    // cancel(), not a drain: a host that ignores the range is sending the whole file.
    await reader.cancel().catch(() => {});
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks).subarray(0, maxBytes)), truncated: length > maxBytes };
}

export class OutsideCalls {
  private sent = 0;
  private running = 0;
  private limited = false;
  private readonly waiting: (() => void)[] = [];
  private readonly deadline: AbortSignal;
  private readonly limits: OutsideLimits;

  constructor(limits: OutsideLimits) {
    this.limits = limits;
    this.deadline = AbortSignal.timeout(limits.totalMs);
  }

  /** True when a limit here stopped a request: then a null can say nothing about the file. */
  get hitLimit(): boolean {
    return this.limited || this.deadline.aborted;
  }

  /** Default ports only: with any port, the answer would tell which ports of a host are open. */
  private allow(url: URL): boolean {
    if (url.port !== '' || url.username || url.password) return false;
    if (this.sent >= this.limits.maxRequests || !checkRateLimit(`outside:${url.hostname}`, PER_HOST).allowed) {
      this.limited = true;
      return false;
    }
    this.sent++;
    return true;
  }

  /** GET the first part of what is at `url`. Never throws; null when it could not be read. */
  async get(url: string, headers: Record<string, string>, maxBytes: number): Promise<OutsideAnswer | null> {
    // One that waits gets the slot of the one that ends, so no third one can take it between.
    if (this.running >= this.limits.atOnce) await new Promise<void>(resolve => this.waiting.push(resolve));
    else this.running++;
    try {
      const signal = AbortSignal.any([this.deadline, AbortSignal.timeout(this.limits.requestMs)]);
      signal.throwIfAborted();
      const result = await safeFetchFollow(url, {
        signal,
        headers: { 'User-Agent': USER_AGENT, ...headers },
        maxRedirects: MAX_REDIRECTS,
        allowHop: hop => this.allow(hop)
      });
      if (!result.ok) return null;
      return { response: result.response, finalUrl: result.finalUrl, ...await readBytes(result.response, maxBytes) };
    } catch {
      return null;
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
