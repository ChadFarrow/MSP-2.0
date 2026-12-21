// What the /api/v1 endpoints share: CORS, the call limit, and a JSON body with a size limit.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { FieldIssue } from '../../src/utils/jsonShape.js';
import { applyCors } from './cors.js';
import { checkRateLimit } from './rateLimiter.js';
import { getClientIp } from './urlSafety.js';

export const API_VERSION = 'v1';
const HOUR_MS = 3600_000;

/** Every refusal has the shape of a 422, so a caller reads one shape. */
export function refuse(res: VercelResponse, status: number, errors: FieldIssue[]) {
  return res.status(status).json({ version: API_VERSION, errors });
}
const refuseCall = (res: VercelResponse, status: number, code: string, message: string) => {
  refuse(res, status, [{ field: '', code, message }]);
};

/**
 * Public: any page or program may call. Safe because no endpoint of /api/v1 reads a cookie
 * or a login. True when the request is answered and the handler must stop.
 */
export function answeredByMethod(req: VercelRequest, res: VercelResponse, methods: string[]): boolean {
  const allowed = [...methods, 'OPTIONS'].join(', ');
  if (applyCors(req, res, { methods: allowed, public: true })) return true;
  if (methods.includes(req.method ?? '')) return false;
  res.setHeader('Allow', allowed);
  refuseCall(res, 405, 'wrong_method', `This address takes ${methods.join(' and ')} only.`);
  return true;
}

/**
 * True when the caller is over `limit` in an hour and the request is answered. `cost` is
 * what this call counts for. Counted for each server instance, like every limit here
 * (rateLimiter.ts), so it slows a caller down and is no security control.
 */
export function refusedByLimit(req: VercelRequest, res: VercelResponse, name: string, limit: number, cost = 1): boolean {
  const key = `${name}:${getClientIp(req)}`;
  let rate = checkRateLimit(key, { limit, windowMs: HOUR_MS });
  for (let i = 1; i < cost; i++) rate = checkRateLimit(key, { limit, windowMs: HOUR_MS });
  if (rate.allowed) return false;
  const seconds = Math.ceil(rate.retryAfterMs / 1000);
  res.setHeader('Retry-After', seconds);
  refuseCall(res, 429, 'too_many_calls', `Too many calls. Wait ${seconds} seconds, then try again.`);
  return true;
}

/** The JSON body, or null when the request is answered with a refusal. */
export function readJson(req: VercelRequest, res: VercelResponse, maxBytes: number): { body: unknown } | null {
  const tooLarge = () => {
    refuseCall(res, 413, 'too_large', `The request can have ${Math.floor(maxBytes / 1000)} kB at most.`);
    return null;
  };
  if (Number(req.headers['content-length']) > maxBytes) return tooLarge();
  if (/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] ?? '')) {
    refuseCall(res, 400, 'not_json', 'Send JSON, with the header Content-Type: application/json.');
    return null;
  }
  try {
    // Vercel parses application/json when `body` is read, and throws on bad JSON.
    // Another content type gives the raw text or bytes.
    let body: unknown = req.body;
    if (typeof body === 'string' || Buffer.isBuffer(body)) {
      if (body.length > maxBytes) return tooLarge();
      body = JSON.parse(body.toString());
    }
    if (body === undefined || body === null) throw new Error('no body');
    if (JSON.stringify(body).length > maxBytes) return tooLarge();
    return { body };
  } catch {
    refuseCall(res, 400, 'not_json', 'The request is not correct JSON. Send a JSON object in the body.');
    return null;
  }
}
