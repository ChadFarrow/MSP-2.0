// "Drop your songs" (/drop), the last page: are the songs and the cover online, and tell the
// music apps. The two feeds are checked and announced by startFeedCheck.ts, as on /start.
import type { LinkProbe } from './linkCheck';
import { getAudioMimeType } from './audioUtils';
import { fetchMediaSize } from './mediaSizeApi';
import { startFeedUrls, type StartDraft } from './startFeeds';
import { checkFile, type FileCheck, type StartFile, type TellResult } from './startFeedCheck';

export interface OnlineFile {
  url: string;
  label: string;
  kind: 'song' | 'cover' | StartFile;
}

/** Everything that must be online, in the order of the ZIP. */
export function onlineFiles(draft: StartDraft): OnlineFile[] {
  const feeds = startFeedUrls(draft);
  return [
    ...draft.songs.map(({ title, mp3Url }): OnlineFile => ({ url: mp3Url, label: title, kind: 'song' })),
    { url: draft.coverUrl, label: 'Cover', kind: 'cover' },
    { url: feeds.release, label: `The ${draft.kind === 'album' ? 'album' : 'song'} file for the apps`, kind: 'release' },
    { url: feeds.artist, label: 'Your artist page for the apps', kind: 'artist' }
  ];
}

const MISSING = 'MSP does not find it at this address. Is the folder in the right place, with the same names?';
const UNREAD: FileCheck = { state: 'unread', message: 'MSP could not look at this one. Open its address and see if it works.' };

/** One song: the size says that it is the whole file. A host that does not tell the size can still play it. */
async function checkSong(url: string, bytes: number, probe: LinkProbe, sizeOf: typeof fetchMediaSize): Promise<FileCheck> {
  const size = await sizeOf(url);
  if (size === bytes) return { state: 'ok' };
  if (size !== null) return { state: 'wrong', message: 'The file there has another size. The upload did not finish, or it is another file. Upload it again.' };
  const seen = await probe({ url, kind: 'audio', roles: ['enclosure'], trackIds: [], mimeType: getAudioMimeType(url) }, new AbortController().signal);
  return seen.status === 'ok' ? { state: 'ok' } : seen.status === 'broken' ? { state: 'wrong', message: MISSING } : UNREAD;
}

interface Tools {
  probe: LinkProbe;
  sizeOf?: typeof fetchMediaSize;
  readFeed?: typeof checkFile;
}

/** Look at every file, a few at a time. */
export async function checkOnline(draft: StartDraft, onResult: (url: string, result: FileCheck) => void, { probe, sizeOf = fetchMediaSize, readFeed = checkFile }: Tools): Promise<void> {
  const left = [...onlineFiles(draft)];
  const look = async ({ url, kind }: OnlineFile): Promise<FileCheck> => {
    if (kind === 'song') return checkSong(url, Number(draft.songs.find(song => song.mp3Url === url)?.fileSize), probe, sizeOf);
    if (kind !== 'cover') return readFeed(url, kind, draft);
    const seen = await probe({ url, kind: 'image', roles: ['artwork'], trackIds: [] }, new AbortController().signal);
    return seen.status === 'ok' ? { state: 'ok' } : seen.status === 'broken' ? { state: 'wrong', message: MISSING } : UNREAD;
  };
  const worker = async () => {
    for (let file = left.shift(); file; file = left.shift()) onResult(file.url, await look(file));
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

type Send = (url: string, which: StartFile, draft: StartDraft, force: boolean) => Promise<TellResult>;
/** Preview branch only: nobody is told. */
const pretend: Send = async () => ({ state: 'told', sure: true });

export interface Announced {
  told: StartDraft['told'];
  /** Set when one feed was not sent. */
  problem?: { which: StartFile; canForce: boolean; message: string };
}

/**
 * Tell the apps of both feeds, the release first. `unread` holds the feeds that MSP could not
 * read in the check: the button said "anyway", so a server that also cannot read them is no surprise.
 */
export async function announce(draft: StartDraft, unread: StartFile[], force: StartFile | null, send: Send = pretend): Promise<Announced> {
  const urls = startFeedUrls(draft);
  const told = { ...draft.told };
  for (const which of ['release', 'artist'] as const) {
    if (told[which] !== 'no') continue;
    let result: TellResult = await send(urls[which], which, draft, force === which);
    if (unread.includes(which) && result.state === 'refused' && !result.missing) result = await send(urls[which], which, draft, true);
    if (result.state !== 'told') {
      const about = which === 'release' ? 'The apps do not know your music yet.' : 'The apps know your music, but not your artist page.';
      return { told, problem: { which, canForce: result.state === 'refused' && !result.missing, message: `${about} ${result.message}` } };
    }
    told[which] = result.sure && !unread.includes(which) ? 'yes' : 'unsure';
  }
  return { told };
}
