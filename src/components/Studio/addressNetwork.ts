// The browser's network for "Check the Addresses" (utils/studio/addressCheck.ts).
import type { AddressNetwork } from '../../utils/studio/addressCheck';
import { probeImage, probeMedia } from '../../utils/mediaProbe';

const TIMEOUT_MS = 15000;

function withTimeout(): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

const looksLikeFeed = (text: string) => text.includes('<rss') || text.includes('<channel');

/**
 * Read a feed fresh: first straight from the host (no cache), then through
 * MSP's /api/proxy-feed for a host that sends no CORS headers. The proxy
 * answers with the host's status in its JSON, so a 404 there is "missing".
 */
async function readFeed(url: string): Promise<{ text: string } | { error: string; missing: boolean }> {
  const direct = withTimeout();
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: direct.signal });
    if (response.status === 404 || response.status === 410) return { error: '404', missing: true };
    if (response.ok) {
      const text = await response.text();
      return looksLikeFeed(text) ? { text } : { error: 'The address serves a file that is not a feed.', missing: false };
    }
  } catch {
    // No CORS headers, or no answer: try the proxy.
  } finally {
    direct.done();
  }
  const proxied = withTimeout();
  try {
    const response = await fetch(`/api/proxy-feed?url=${encodeURIComponent(url)}`, { signal: proxied.signal });
    if (response.ok) {
      const text = await response.text();
      return looksLikeFeed(text) ? { text } : { error: 'The address serves a file that is not a feed.', missing: false };
    }
    const body = (await response.json().catch(() => null)) as { status?: number; error?: string } | null;
    if (body?.status === 404 || body?.status === 410) return { error: '404', missing: true };
    return { error: body?.error ?? `MSP could not read the feed (${response.status}).`, missing: false };
  } catch {
    return { error: 'The host did not answer.', missing: false };
  } finally {
    proxied.done();
  }
}

async function head(url: string): Promise<{ status: number; size: number | null } | null> {
  const timer = withTimeout();
  try {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: timer.signal });
    const length = response.headers.get('content-length');
    const size = length !== null && /^\d+$/.test(length) ? Number(length) : null;
    return { status: response.status, size };
  } catch {
    return null;
  } finally {
    timer.done();
  }
}

async function loads(url: string, role: 'audio' | 'image'): Promise<boolean> {
  const timer = withTimeout();
  try {
    const result = role === 'image' ? await probeImage(url, timer.signal) : await probeMedia(url, 'audio', timer.signal);
    return result.status === 'ok';
  } finally {
    timer.done();
  }
}

export const browserAddressNetwork: AddressNetwork = { readFeed, head, loads };

/** Save bytes as a file on this computer. */
export function downloadBytes(data: Uint8Array | string, fileName: string, type: string): void {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
