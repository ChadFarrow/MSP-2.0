// "Add your songs" (/add), the last page: are the songs and the covers online, and tell the
// music apps. The feeds are checked and announced by startFeedCheck.ts, as on /start.
import type { LinkProbe } from './linkCheck';
import { getAudioMimeType } from './audioUtils';
import { artistPageUrl, CATALOG_FILE, freeUrlOf, MSP_FOLDER, readCatalog, withTold, type Catalog } from './dropCatalog';
import { isInAppsAt } from './inApps';
import { fetchMediaSize } from './mediaSizeApi';
import { releaseTitle, startFeedUrls, type StartDraft, type Told } from './startFeeds';
import { isRealTest } from './api';
import { checkFile, tellApps, type FileCheck, type StartFile, type TellResult } from './startFeedCheck';

export interface OnlineFile {
  url: string;
  label: string;
  kind: 'song' | 'cover' | StartFile;
  /** The title of its release, or '' for the artist page. */
  group: string;
  /** The release that it belongs to. For the artist page: the newest one, with the date of the page. */
  draft: StartDraft;
  bytes?: number;
  /** Only a feed: its free address, when the apps know it there. */
  was?: string;
}

/** What the apps do not know yet, in the order of the ZIP. A release that did not change is not checked again. */
export function pendingFiles(catalog: Catalog): OnlineFile[] {
  const { releases, changedAt, told } = catalog;
  const feed = (url: string) => ({ url, was: freeUrlOf(url, catalog) });
  return [
    ...releases.filter(draft => draft.told.release === 'no').flatMap((draft): OnlineFile[] => {
      const about = { group: releaseTitle(draft), draft };
      return [
        ...draft.songs.map(({ title, mp3Url, fileSize }): OnlineFile => ({ ...about, url: mp3Url, label: title, kind: 'song', bytes: Number(fileSize) })),
        { ...about, url: draft.coverUrl, label: 'Art', kind: 'cover' },
        { ...about, ...feed(startFeedUrls(draft).release), label: `The ${draft.kind === 'album' ? 'album' : 'song'} file for the apps`, kind: 'release' }
      ];
    }),
    ...(told === 'no' && releases[0].photoUrl ? [{ group: '', draft: releases[0], url: releases[0].photoUrl, label: 'Your photo', kind: 'cover' as const }] : []),
    ...(told === 'no' ? [{ group: '', draft: { ...releases[0], changedAt }, ...feed(startFeedUrls(releases[0]).artist), label: 'Your artist page for the apps', kind: 'artist' as const }] : [])
  ];
}

const MISSING = 'MSP does not find it at this address. Is the folder in the right place, with the same names?';
const UNREAD: FileCheck = { state: 'unread', message: 'MSP could not look at this one. Open its address and see if it works.' };

/** One song: the size says that it is the whole file. A host that does not tell the size can still play it. */
async function checkSong(url: string, bytes: number | undefined, probe: LinkProbe, sizeOf: typeof fetchMediaSize): Promise<FileCheck> {
  const size = await sizeOf(url);
  if (size === bytes) return { state: 'ok' };
  if (size !== null) return { state: 'wrong', message: 'The file there has another size. The upload did not finish, or it is another file. Upload it again.' };
  const seen = await probe({ url, kind: 'audio', roles: ['enclosure'], trackIds: [], mimeType: getAudioMimeType(url) }, new AbortController().signal);
  return seen.status === 'ok' ? { state: 'ok' } : seen.status === 'broken' ? { state: 'wrong', message: MISSING } : UNREAD;
}

/** The list that MSP wrote in the storage the last time, or null when there is none. Throws when the storage does not answer. */
export async function readStored(site: string): Promise<Catalog | null> {
  const response = await fetch(`${site}/${MSP_FOLDER}/${CATALOG_FILE}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`the list: ${response.status}`);
  return readCatalog(await response.json().catch(() => null));
}

/**
 * The list with what the apps know. Before 2026-12-28 it did not learn that MSP had told them, so there a "no" can be wrong on
 * another device. Such a list has no `wrote`. The index says it then, and MSP does not tell the apps a second time.
 * `here`: the same list as this browser has it, with what it told.
 */
export async function withKnown(list: Catalog, here: Catalog | null = null, known: typeof isInAppsAt = isInAppsAt): Promise<Catalog> {
  const told = here ? [...here.releases.map((draft): [string, Told] => [startFeedUrls(draft).release, draft.told.release]), [artistPageUrl(here), here.told] as [string, Told]] : [];
  const catalog = withTold(list, Object.fromEntries(told.filter(([, answer]) => answer !== 'no')));
  if (catalog.wrote) return catalog;
  const feeds = [...catalog.releases.filter(({ told }) => told.release === 'no').map(draft => startFeedUrls(draft).release), ...(catalog.told === 'no' ? [artistPageUrl(catalog)] : [])];
  const there = await Promise.all(feeds.map(async url => ((await known(url)) === true ? [url] : [])));
  return withTold(catalog, Object.fromEntries(there.flat().map(url => [url, 'yes' as const])));
}

interface Tools {
  probe: LinkProbe;
  sizeOf?: typeof fetchMediaSize;
  readFeed?: typeof checkFile;
}

/** Look at every file, a few at a time. */
export async function checkOnline(files: OnlineFile[], onResult: (url: string, result: FileCheck) => void, { probe, sizeOf = fetchMediaSize, readFeed = checkFile }: Tools): Promise<void> {
  const left = [...files];
  const look = async ({ url, kind, draft, bytes }: OnlineFile): Promise<FileCheck> => {
    if (kind === 'song') return checkSong(url, bytes, probe, sizeOf);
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
/** Preview branch only: nobody is told, but for the one test address. */
const pretend: Send = async (url, which, draft, force) => (isRealTest(url) ? tellApps(url, which, draft, force) : { state: 'told', sure: true });

export interface Announced {
  /** By the address of the feed. */
  told: Record<string, Told>;
  /** Set when a feed was not sent. The ones after it were not tried. */
  problem?: { url: string; canForce: boolean; message: string };
}

/** Does the old address lead to the new one? Asked from the browser: both addresses are of the artist's storage. */
async function leadsTo(was: string, url: string): Promise<boolean> {
  try {
    return (await fetch(was, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(10_000) })).url === url;
  } catch {
    return false;
  }
}

/**
 * The address to announce. DO NOT announce the new address of a moved feed first: Podcast Index keeps one
 * entry for each address, so it makes a second entry, and then it cannot give the new address to the old one.
 * Told of the old address, it reads the 301 there and changes its entry. After that the new address is safe.
 */
async function addressFor({ url, was }: OnlineFile, { leads, known }: Moves): Promise<string> {
  return was && (await leads(was, url)) && (await known(url)) !== true ? was : url;
}

interface Moves { leads: typeof leadsTo; known: typeof isInAppsAt }

/**
 * Tell the apps of each feed, the artist page last. `unread` holds the addresses that MSP could not
 * read in the check: the button said "anyway", so a server that also cannot read them is no surprise.
 */
export async function announce(files: OnlineFile[], unread: string[], force: string | null, send: Send = pretend, moves: Moves = { leads: leadsTo, known: isInAppsAt }): Promise<Announced> {
  const told: Announced['told'] = {};
  for (const file of files) {
    const { url, kind, group, draft } = file;
    if (kind !== 'release' && kind !== 'artist') continue;
    // Preview branch only: nobody was told of the free address, so the test domain has nothing to move.
    const address = send === pretend && isRealTest(url) ? url : await addressFor(file, moves);
    let result: TellResult = await send(address, kind, draft, force === url);
    if (unread.includes(url) && result.state === 'refused' && !result.missing) result = await send(address, kind, draft, true);
    if (result.state !== 'told') {
      const about = kind === 'release' ? `The apps do not know “${group}” yet.` : Object.keys(told).length > 0 ? 'The apps know your music, but not your artist page.' : 'The apps do not know your new artist page yet.';
      return { told, problem: { url, canForce: result.state === 'refused' && !result.missing, message: `${about} ${result.message}` } };
    }
    told[url] = result.sure && !unread.includes(url) ? 'yes' : 'unsure';
  }
  return { told };
}
