// "Check the Addresses" (docs/studio-parity.md): after the artist uploads the
// files by hand, MSP reads each public address again and says, file by file,
// whether the host serves what MSP made.
//
// - The feed: read it (directly, or through /api/proxy-feed when the host
//   sends no CORS headers) and compare its podcast:guid, and its
//   lastBuildDate with the one MSP wrote.
// - A song or the cover: a HEAD request for the size. A host that sends no
//   CORS headers can not tell the size to a web page, so MSP then loads the
//   file in an <audio> or <img> element: "loads" is all it can know.
//
// The network is injected, so the rules are tested in node.
export type AddressStatus = 'ok' | 'missing' | 'different' | 'loads' | 'unreadable';

export interface AddressTarget {
  url: string;
  role: 'feed' | 'audio' | 'image';
  /** The size MSP knows for the file (bytes), when it made or read it. */
  size?: number;
  /** For the feed: the podcast:guid and the lastBuildDate MSP wrote. */
  podcastGuid?: string;
  lastBuildDate?: string;
}

export interface AddressResult {
  url: string;
  status: AddressStatus;
  detail: string;
}

export interface AddressNetwork {
  /** The feed text, or null with a reason ("404", "not a feed", "no answer"). */
  readFeed(url: string): Promise<{ text: string } | { error: string; missing: boolean }>;
  /** HEAD: the status and Content-Length, or null when the browser got no answer (CORS, offline). */
  head(url: string): Promise<{ status: number; size: number | null } | null>;
  /** Load in a media element, for a host that sends no CORS headers. */
  loads(url: string, role: 'audio' | 'image'): Promise<boolean>;
}

const guidOf = (xml: string) => xml.match(/<podcast:guid>\s*([^<]{1,200}?)\s*<\/podcast:guid>/i)?.[1]?.trim().toLowerCase() ?? null;
const buildDateOf = (xml: string) => xml.match(/<lastBuildDate>\s*([^<]{1,80}?)\s*<\/lastBuildDate>/i)?.[1] ?? null;

function sameDate(a: string, b: string): boolean {
  const x = new Date(a).getTime();
  const y = new Date(b).getTime();
  return Number.isFinite(x) && Number.isFinite(y) ? x === y : a.trim() === b.trim();
}

export async function checkAddress(target: AddressTarget, net: AddressNetwork): Promise<AddressResult> {
  const { url } = target;
  if (target.role === 'feed') {
    const read = await net.readFeed(url);
    if ('error' in read) {
      return { url, status: read.missing ? 'missing' : 'unreadable', detail: read.missing ? 'The host has no file at this address.' : read.error };
    }
    const guid = guidOf(read.text);
    if (target.podcastGuid && guid !== target.podcastGuid.trim().toLowerCase()) {
      return { url, status: 'different', detail: guid ? 'This address serves another feed (another podcast:guid).' : 'This address serves a file with no podcast:guid.' };
    }
    const date = buildDateOf(read.text);
    if (target.lastBuildDate && date && !sameDate(date, target.lastBuildDate)) {
      return { url, status: 'different', detail: `The host serves an older or newer copy (lastBuildDate ${date}). Upload the feed file again.` };
    }
    return { url, status: 'ok', detail: 'The feed is there.' };
  }

  const head = await net.head(url);
  if (head) {
    if (head.status === 404 || head.status === 410) return { url, status: 'missing', detail: 'The host has no file at this address.' };
    if (head.status >= 400) return { url, status: 'unreadable', detail: `The host answered ${head.status}.` };
    if (target.size && head.size !== null && head.size !== target.size) {
      return { url, status: 'different', detail: `The host has ${head.size} bytes; the file MSP named has ${target.size}. Upload it again.` };
    }
    return { url, status: 'ok', detail: head.size !== null ? `The file is there (${head.size} bytes).` : 'The file is there.' };
  }
  const loads = await net.loads(url, target.role);
  return loads
    ? { url, status: 'loads', detail: 'The file loads. The host does not let MSP read its size.' }
    : { url, status: 'missing', detail: 'The file does not load from this address.' };
}

/** Check every address, a few at a time, in the order given. */
export async function checkAddresses(
  targets: AddressTarget[],
  net: AddressNetwork,
  onResult?: (result: AddressResult) => void,
  concurrency = 4
): Promise<AddressResult[]> {
  const results: AddressResult[] = new Array(targets.length);
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const index = next++;
      const result = await checkAddress(targets[index], net);
      results[index] = result;
      onResult?.(result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, worker));
  return results;
}
