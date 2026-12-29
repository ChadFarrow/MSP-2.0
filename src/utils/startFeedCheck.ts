// The last page of the first release setup (/start): are the right files online, and
// tell the music apps. Nothing here runs before the artist presses a button.
import { apiFetch } from './api';
import { releaseWord, type StartDraft } from './startFeeds';
import { normalizeFeedUrl } from './urlValidation';
import { isGuardRefusal } from './verifyFeedUrl';
import { parseRssFeed } from './xmlParser';

export type StartFile = 'release' | 'artist';
type Send = typeof apiFetch;

export type FileCheck =
  | { state: 'ok' }
  /** Certain: this address does not have the file. The apps must not be told. */
  | { state: 'wrong'; message: string }
  /** MSP could not look. The file can be fine, so the artist may go on. */
  | { state: 'unread'; message: string };

const NOT_A_FEED = 'There is something at this address, but not the file. Copy the address of the file itself, not of the page that shows it.';

/** Compare a file that is online with the draft it was made from. */
export function readFileCheck(xml: string, which: StartFile, draft: StartDraft): FileCheck {
  const wrong = (message: string): FileCheck => ({ state: 'wrong', message });
  let online;
  try {
    // Both feeds have their GUID and date in the same place of the channel.
    online = parseRssFeed(xml);
  } catch {
    return wrong(NOT_A_FEED);
  }
  const guids: Record<StartFile, string> = { release: draft.releaseFeedGuid, artist: draft.artistFeedGuid };
  const other: StartFile = which === 'release' ? 'artist' : 'release';
  const word = releaseWord(draft);
  if (online.podcastGuid === guids[other]) return wrong(`This is ${other === 'release' ? `your ${word} file` : 'your artist page'}. ${which === 'release' ? `The ${word} file` : 'The artist page'} must be here. Did the two files change places?`);
  if (online.podcastGuid !== guids[which]) return wrong('This is another feed, not the file that you downloaded here.');
  // A newer file with the same GUID comes from the editor, after "Open in the editor".
  if (!(Date.parse(online.lastBuildDate) >= Date.parse(draft.changedAt))) {
    return wrong('This is an older copy. You changed an answer after you downloaded it. Download the file again and upload it over the old one. Did you do that already? Wait a few minutes, then check again.');
  }
  return { state: 'ok' };
}

/** The error codes of api/proxy-feed.ts that say for certain that the file is not there. */
const CERTAIN: Record<string, string> = {
  'not-found': 'There is no file at this address. Look at the file name and the folder, or put the file there again.',
  'not-a-feed': NOT_A_FEED,
  'unsafe-address': 'This address is not on the public internet.',
  'invalid-url': 'This address does not work. Copy it again.'
};
const UNSURE: Record<string, string> = {
  blocked: 'MSP is not allowed to read the file. The music apps can meet the same block. Look for “bot protection” in the settings of your domain or your website.',
  timeout: 'The address did not answer in time. Check again in a minute.',
  'rate-limited': 'You checked many times in a short time. Wait some minutes, then check again.'
};

/** Read one of the two files from its address, as the music apps will. */
export async function checkFile(url: string, which: StartFile, draft: StartDraft, send: Send = apiFetch): Promise<FileCheck> {
  let code = '';
  try {
    // The proxy lets a browser keep its answer for a minute: too long after a new upload.
    const response = await send(`/api/proxy-feed?url=${encodeURIComponent(normalizeFeedUrl(url))}`, { cache: 'no-store' });
    if (response.ok) return readFileCheck(await response.text(), which, draft);
    code = ((await response.json()) as { code?: string } | null)?.code ?? '';
  } catch {
    // No answer from MSP, or one that is no JSON: this says nothing about the file.
  }
  if (Object.hasOwn(CERTAIN, code)) return { state: 'wrong', message: CERTAIN[code] };
  return { state: 'unread', message: Object.hasOwn(UNSURE, code) ? UNSURE[code] : 'MSP could not read the file now. Check again in a minute.' };
}

export type TellResult =
  /** `sure` is false when the address was forced, or when Podcast Index did not take the feed. */
  | { state: 'told'; sure: boolean }
  /** The server found the address blocked or empty. `force` sends it anyway. */
  | { state: 'refused'; missing: boolean; message: string }
  | { state: 'failed'; message: string };

/** Tell Podcast Index and the apps that listen to podping about one of the two feeds. */
export async function tellApps(url: string, which: StartFile, draft: StartDraft, force: boolean, send: Send = apiFetch): Promise<TellResult> {
  const params = new URLSearchParams({
    url: normalizeFeedUrl(url),
    guid: which === 'release' ? draft.releaseFeedGuid : draft.artistFeedGuid,
    medium: which === 'release' ? 'music' : 'publisher'
  });
  if (force) params.set('force', '1');
  const failed: TellResult = { state: 'failed', message: 'MSP could not send the message now. Try again in a minute.' };
  try {
    const response = await send(`/api/pubnotify?${params}`);
    if (response.status === 429) return { state: 'failed', message: 'You sent this many times in a short time. Wait an hour, then try again.' };
    const body = (await response.json()) as { addResult?: { status?: unknown; httpStatus?: unknown } | null } | null;
    // A new feed has no id yet: Podcast Index queues it and answers with `status` true. That is a success.
    // A 401 is about MSP's own key, which can only read: it says nothing about the artist's files.
    const add = body?.addResult;
    if (response.ok) return { state: 'told', sure: !force && (!add || String(add.status) === 'true' || add.httpStatus === 401) };
    // The words of the server are for people who know what a feed is.
    if (isGuardRefusal(body)) {
      const missing = body.reachability.reason === 'not-found';
      return { state: 'refused', missing, message: missing ? CERTAIN['not-found'] : UNSURE.blocked };
    }
    return failed;
  } catch {
    return failed;
  }
}
