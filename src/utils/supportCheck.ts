import { apiFetch } from './api';
import { isLightningAddress } from './addressUtils';
import type { DropRelease } from './dropRelease';
import { isWebAddress, ownAddress } from './startFeeds';
import { normalizeFeedUrl } from './urlValidation';

/** What /api/support-check says. `unknown`: the site is down, or it does not say. */
export type Found = 'yes' | 'no' | 'unknown';
export type SupportKind = 'url' | 'address';

/** What to ask for, as the feed gets it. Empty when it is no address yet: then there is nothing to ask. */
export function askable(kind: SupportKind, typed: string): string {
  if (kind === 'url') {
    const url = normalizeFeedUrl(typed);
    return isWebAddress(url) ? url : '';
  }
  const address = ownAddress({ lightningAddress: typed });
  return isLightningAddress(address) && !address.includes(':') ? address : '';
}

const asked = new Map<string, Promise<Found>>();

async function ask(kind: SupportKind, value: string): Promise<Found> {
  try {
    const response = await apiFetch(`/api/support-check?${kind}=${encodeURIComponent(value)}`, { signal: AbortSignal.timeout(10_000) });
    const { found } = response.ok ? await response.json() as { found?: unknown } : {};
    return found === 'yes' || found === 'no' ? found : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Asks once for each address. After "unknown" the next question goes out again. */
export function checkSupport(kind: SupportKind, value: string): Promise<Found> {
  const key = `${kind} ${value}`;
  const before = asked.get(key);
  if (before) return before;
  const answer = ask(kind, value);
  asked.set(key, answer);
  void answer.then(found => { if (found === 'unknown') asked.delete(key); });
  return answer;
}

/** The field that names something that does not exist, or null. */
export async function missingSupport(r: Pick<DropRelease, 'supportUrl' | 'lightning'>): Promise<'supportUrl' | 'lightningAddress' | null> {
  const [url, address] = [askable('url', r.supportUrl), askable('address', r.lightning)];
  const [page, wallet] = await Promise.all([url ? checkSupport('url', url) : null, address ? checkSupport('address', address) : null]);
  return page === 'no' ? 'supportUrl' : wallet === 'no' ? 'lightningAddress' : null;
}
