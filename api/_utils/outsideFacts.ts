// The facts that /api/v1/build-feed reads from other hosts: the size and length of an audio
// file, the size of a picture, whether a Lightning address answers, and where Podcast Index
// has a GUID. None of them throws, and none returns bytes or a status of the other host.
import { MIN_PLAUSIBLE_MEDIA_BYTES } from '../../src/utils/audioUtils.js';
import type { FileFacts } from '../../src/utils/buildFeed.js';
import type { LinkResult } from '../../src/utils/linkCheck.js';
import { urlKey } from '../../src/utils/publisherParties.js';
import { readMediaSize } from '../media-size.js';
import { id3Length, imageSize, mp3Seconds } from './fileFacts.js';
import type { OutsideCalls } from './outsideCalls.js';
import { getAuthHeaders } from './podcastIndex.js';

const AUDIO_PART = 64 * 1024;
// The size of a JPEG stands after its EXIF and color data, which can take 100 kB.
const IMAGE_PART = 256 * 1024;
const LNURL_PART = 16 * 1024;
const INDEX_TIMEOUT_MS = 5_000;

const range = (from: number, length: number) => ({ Range: `bytes=${from}-${from + length - 1}` });

/** The size of an MP3 file and how long it plays; null for what its first part does not say. */
export async function readAudioFile(outside: OutsideCalls, url: string): Promise<FileFacts> {
  const first = await outside.get(url, range(0, AUDIO_PART), AUDIO_PART);
  if (!first) return { bytes: null, seconds: null };
  const total = readMediaSize(first.response).bytes;
  const bytes = total !== null && total >= MIN_PLAUSIBLE_MEDIA_BYTES ? total : null;

  const tag = id3Length(first.bytes);
  let audio = first.bytes.subarray(tag);
  // A tag with a cover in it pushes the audio out of the first part: read again behind it.
  if (tag > AUDIO_PART / 2) {
    const second = await outside.get(first.finalUrl, range(tag, AUDIO_PART), AUDIO_PART);
    // A host that ignores the range sends the start of the file again.
    if (!second?.response.headers.get('content-range')?.startsWith(`bytes ${tag}-`)) return { bytes, seconds: null };
    audio = second.bytes;
  }
  return { bytes, seconds: mp3Seconds(audio, bytes === null ? null : bytes - tag) };
}

/** Whether a picture loads, and its size: what the editor's link check asks of the browser. */
export async function readImage(outside: OutsideCalls, url: string): Promise<LinkResult> {
  const answer = await outside.get(url, range(0, IMAGE_PART), IMAGE_PART);
  if (!answer && outside.hitLimit) return { status: 'unknown', reason: 'timeout' };
  if (!answer || (answer.response.status !== 200 && answer.response.status !== 206)) return { status: 'broken' };
  const size = imageSize(answer.bytes);
  if (size) return { status: 'ok', ...size };
  // An error or login page with status 200 is not a picture.
  return /^text\//i.test(answer.response.headers.get('content-type') ?? '') ? { status: 'broken' } : { status: 'ok' };
}

/** Whether a Lightning address can take a payment, by its LNURL-pay answer (LUD-16). null: a limit stopped the question. */
export async function lightningAddressAnswers(outside: OutsideCalls, address: string): Promise<boolean | null> {
  const [user, domain] = address.toLowerCase().split('@');
  try {
    const url = new URL(`https://${domain}/.well-known/lnurlp/${encodeURIComponent(user)}`);
    // "name@example.com/other" has the form of an address, but names another path.
    if (url.host !== domain) return false;
    const answer = await outside.get(url.href, { Accept: 'application/json' }, LNURL_PART);
    if (!answer && outside.hitLimit) return null;
    if (!answer?.response.ok) return false;
    return JSON.parse(new TextDecoder().decode(answer.bytes))?.tag === 'payRequest';
  } catch {
    return false;
  }
}

const withoutScheme = (url: string) => urlKey(url).replace(/^https?:\/\//, '');

/**
 * The other address at which Podcast Index has a feed with this GUID, or null: not there,
 * there at `feedUrl`, or no answer. Podcast Index is a fixed host, so no guard is needed.
 */
export async function otherFeedWithGuid(guid: string, feedUrl: string): Promise<string | null> {
  const headers = getAuthHeaders();
  if (!headers) return null;
  try {
    const response = await fetch(`https://api.podcastindex.org/api/1.0/podcasts/byguid?guid=${encodeURIComponent(guid)}`, {
      headers, signal: AbortSignal.timeout(INDEX_TIMEOUT_MS)
    });
    const known: unknown = (await response.json())?.feed?.url;
    return typeof known === 'string' && known && withoutScheme(known) !== withoutScheme(feedUrl) ? known.slice(0, 300) : null;
  } catch {
    return null;
  }
}
