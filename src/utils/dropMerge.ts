// "Add your songs" (/add): what the storage has already, before MSP writes there. Two rules (Chad, 2026-12-28):
// what the artist added to a feed somewhere else stays, for example in the full editor, and a new release or song
// never takes the address of an old one.
import { XMLValidator } from 'fast-xml-parser';
import { artistPageXml, takeCatalog, type Catalog, type Music } from './dropCatalog';
import { formatRFC822Date } from './dateUtils';
import { isTaken, MUSIC_FOLDER, releaseFolder, sumOf } from './dropRelease';
import { musicFiles, type MusicFile } from './dropZip';
import { ARTIST_FILE_NAME, buildStartFeeds, releaseTitle, type StartDraft } from './startFeeds';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';

type Fields = Record<string, unknown>;
type Ask = typeof fetch;

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const MADE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
/** The parser gives a new `id` to some parts each time, and the order of the names says nothing. */
const plain = (value: unknown): string => JSON.stringify(value, (_, part: unknown) => (isFields(part)
  ? Object.fromEntries(Object.entries(part).filter(([name, one]) => name !== 'id' || !MADE_ID.test(String(one))).sort(([a], [b]) => (a < b ? -1 : 1))) : part)) ?? '';
const same = (a: unknown, b: unknown): boolean => plain(a) === plain(b);

/** The lists whose parts are compared one by one, with what names a part. */
const LISTS: Record<string, string> = { tracks: 'guid', remoteItems: 'feedGuid' };
/** What a page of the artist shows. A change of it here and also somewhere else is a question. */
const NAMES: Record<string, string> = {
  title: 'the title', author: 'the artist name', description: 'the text', imageUrl: 'the art', link: 'the website',
  value: 'who gets paid', funding: 'the support link', explicit: 'the mark for explicit lyrics', language: 'the language'
};

/** `old`: what MSP wrote the last time. `mine`: what it wants to write. `theirs`: what is online. */
function mergeFields(old: Fields, mine: Fields, theirs: Fields, automatic: ReadonlySet<string>, asks: string[]): Fields {
  const out = { ...theirs };
  for (const name of new Set([...Object.keys(mine), ...Object.keys(old)])) {
    if (name in LISTS) out[name] = mergeList(LISTS[name], old[name] as Fields[], mine[name] as Fields[], theirs[name] as Fields[], automatic, asks);
    else if (same(mine[name], old[name]) || same(mine[name], theirs[name])) continue;
    else if (same(theirs[name], old[name])) out[name] = mine[name];
    // The artist did not type this one here: MSP made it from something else.
    else if (!automatic.has(name)) {
      if (name in NAMES) asks.push(NAMES[name]);
      out[name] = mine[name];
    }
  }
  return out;
}

function mergeList(key: string, old: Fields[], mine: Fields[], theirs: Fields[], automatic: ReadonlySet<string>, asks: string[]): Fields[] {
  const by = (list: Fields[]) => new Map(list.map(one => [one[key], one]));
  const [before, now, online] = [by(old), by(mine), by(theirs)];
  const moved = !same([...before.keys()], [...now.keys()]);
  // What is not in `old` came from somewhere else, and stays. What is only in `old` went out here.
  const stays = theirs.filter(one => now.has(one[key]) || !before.has(one[key]));
  const lost = mine.filter(one => !online.has(one[key]));
  for (const one of lost) if (before.has(one[key])) asks.push(`“${String(one.title)}”, which you took out there`);
  const order = moved ? [...mine, ...stays.filter(one => !now.has(one[key]))] : [...stays, ...lost];
  const merged = order.map(one => {
    const [was, here, there] = [before.get(one[key]), now.get(one[key]), online.get(one[key])];
    return here && there ? mergeFields(was ?? here, here, there, automatic, asks) : one;
  });
  // A song that came in between would have the number of another one.
  return key === 'guid' && (moved || lost.length > 0) ? merged.map((one, i) => ({ ...one, trackNumber: i + 1, episode: i + 1 })) : merged;
}

interface Payee { address: string; name: string }
const payeesOf = (feed: Fields): Payee[] => ((feed.value as { recipients?: Payee[] } | undefined)?.recipients ?? []);

/** The artist typed another Lightning address here: it takes the place of the old one in every payment of the feed, and each split stays as it is. */
function withPayee(feed: Fields, from: Payee, to: Payee): Fields {
  const change = (value: unknown) => (isFields(value) ? { ...value, recipients: (value.recipients as Payee[]).map(one => (one.address === from.address ? { ...one, address: to.address, name: one.name === from.name ? to.name : one.name } : one)) } : value);
  return { ...feed, value: change(feed.value), ...(Array.isArray(feed.tracks) ? { tracks: feed.tracks.map((track: Fields) => ({ ...track, value: change(track.value) })) } : {}) };
}

/** What the artist changed here, put into the feed that is online. */
function merge(old: Fields, mine: Fields, theirs: Fields, automatic: ReadonlySet<string>, asks: string[]): Fields {
  // MSP writes the artist first, then the 1% shares.
  const [[was], [is]] = [payeesOf(old), payeesOf(mine)];
  if (!was || !is || same(was, is)) return mergeFields(old, mine, theirs, automatic, asks);
  return mergeFields(withPayee(old, was, is), mine, withPayee(theirs, was, is), automatic, asks);
}

interface Feed {
  /** Below MUSIC_FOLDER. */
  path: string;
  /** For the question. */
  name: string;
  /** Does this upload change it? */
  pending: boolean;
  mine: string;
  old: { url: string; xml: string } | null;
  automatic: ReadonlySet<string>;
  read: (xml: string) => Fields;
  write: (feed: Fields) => string;
}

const album = { read: (xml: string) => parseRssFeed(xml) as unknown as Fields, write: (feed: Fields) => generateRssFeed(feed as never) };
const publisher = { read: (xml: string) => parsePublisherRssFeed(xml) as unknown as Fields, write: (feed: Fields) => generatePublisherRssFeed(feed as never) };
const only = (...fields: (string | false)[]) => new Set(fields.filter(field => field !== false));

function feedsOf(catalog: Catalog, last: Catalog | null): Feed[] {
  const [first] = catalog.releases;
  const before = new Map(last?.releases.map(draft => [draft.releaseFeedGuid, draft]));
  const page = last?.releases[0];
  return [
    ...catalog.releases.map((draft: StartDraft): Feed => {
      const was = before.get(draft.releaseFeedGuid);
      return {
        ...album, path: draft.releaseFile, name: `“${releaseTitle(draft)}”`, pending: draft.told.release === 'no', mine: buildStartFeeds(draft).releaseXml,
        old: was ? { url: `${was.folderUrl}/${was.releaseFile}`, xml: buildStartFeeds(was).releaseXml } : null,
        automatic: only(draft.releaseText === `${releaseTitle(draft)} by ${draft.artistName}` && 'description', !draft.website && 'link')
      };
    }),
    {
      ...publisher, path: ARTIST_FILE_NAME, name: 'your artist page', pending: catalog.told === 'no', mine: artistPageXml(catalog.releases, catalog.changedAt),
      old: page?.artistFeedGuid === first.artistFeedGuid ? { url: `${page.folderUrl}/${ARTIST_FILE_NAME}`, xml: artistPageXml(last!.releases, last!.changedAt) } : null,
      automatic: only(!first.artistText && 'description', !first.website && 'link', !first.photoUrl && 'imageUrl')
    }
  ];
}

/** A feed of the storage, or null when there is none. `noted`: did its upload note the checksum, as MSP does? */
async function readFeed(url: string, ask: Ask): Promise<{ xml: string; sum: string; noted: boolean } | null> {
  const response = await ask(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`a feed: ${response.status}`);
  const file = await response.blob();
  const sum = await sumOf(file);
  return { xml: await file.text(), sum, noted: response.headers.get('x-sha256') === sum };
}

/** `other`: the storage has another release at the address of this one. `unread`: MSP cannot read the feed there. It writes nothing then: what it does not know would be lost. */
export class KeepError extends Error {
  readonly why: 'other' | 'unread';
  constructor(why: KeepError['why'], name: string) {
    super(name);
    this.why = why;
  }
}

export interface Kept {
  /** Feeds to write in place of those that MSP makes, by path. */
  feeds: Map<string, string>;
  /** For the list, as Catalog.wrote. */
  wrote: Record<string, string>;
  /** What the artist changed here and also somewhere else. The upload takes what is on this page. */
  asks: string[];
}

/** Looks at each feed online before MSP writes it. `last`: the list in the storage, which says what MSP wrote there. */
export async function keepOnline(catalog: Catalog, last: Catalog | null, ask: Ask = fetch): Promise<Kept> {
  const kept: Kept = { feeds: new Map(), wrote: {}, asks: [] };
  const { folderUrl } = catalog.releases[0];
  await Promise.all(feedsOf(catalog, last).map(async ({ path, name, pending, mine, old, automatic, read, write }) => {
    const url = `${folderUrl}/${path}`;
    const noted = last?.wrote?.[path];
    kept.wrote[path] = await sumOf(new Blob([mine]));
    let online = await readFeed(url, ask);
    // Another account has no feed yet: what the artist added is at the old address. That place can be gone.
    if (!online && old && old.url !== url) {
      online = await readFeed(old.url, ask).catch(() => { kept.asks.push(`${name}: MSP cannot read the one at the old address`); return null; });
    }
    // A list from before 2026-12-28 has no checksums.
    if (!online || (noted === undefined ? online.noted : online.sum === noted)) {
      if (online && !old && path !== ARTIST_FILE_NAME && !online.xml.includes(guidOf(mine))) throw new KeepError('other', name);
      return;
    }
    if (!old && !online.xml.includes(guidOf(mine))) {
      if (path !== ARTIST_FILE_NAME) throw new KeepError('other', name);
      kept.asks.push(`${name}: MSP did not make the one in your storage`);
      return;
    }
    kept.wrote[path] = '';
    // Nothing of it changed here, so not one letter changes there.
    if (!pending && url === old?.url) {
      kept.feeds.set(path, online.xml);
      return;
    }
    const asks: string[] = [];
    // The parser also takes a file that ends in the middle, and would find fewer songs in it.
    if (XMLValidator.validate(online.xml) !== true) throw new KeepError('unread', name);
    try {
      const [theirs, now] = [read(online.xml), read(mine)];
      const merged = merge(old ? read(old.xml) : now, now, theirs, automatic, asks);
      const undated = (feed: Fields) => ({ ...feed, lastBuildDate: '' });
      const newer = Date.parse(String(theirs.lastBuildDate)) >= Date.parse(String(now.lastBuildDate));
      kept.feeds.set(path, newer && same(undated(merged), undated(theirs)) ? online.xml : write({ ...merged, lastBuildDate: formatRFC822Date(new Date()) }));
    } catch {
      throw new KeepError('unread', name);
    }
    if (asks.length > 0) kept.asks.push(`${name}: ${[...new Set(asks)].join(', ')}`);
  }));
  return kept;
}

const guidOf = (xml: string): string => /<podcast:guid>([^<]+)</.exec(xml)?.[1] ?? xml;

/** The files of an upload, with the feeds that keep what is online. */
export function keptFiles(entries: Music['entries'], catalog: Catalog, { feeds }: Kept): MusicFile[] {
  return musicFiles(entries, catalog).map(one => {
    const xml = feeds.get(one.path.slice(MUSIC_FOLDER.length + 1));
    return xml === undefined ? one : { ...one, file: new Blob([xml]) };
  });
}

/**
 * The catalog for an upload. A release that went out leaves its files in the storage, and the apps can still play it,
 * so what is new looks for a name that nothing there has. The same file of an upload that stopped keeps its name.
 */
export async function takeFresh(music: Music, ask: Ask = fetch): Promise<Catalog> {
  const used = new Set<string>();
  const now = new Date();
  for (;;) {
    const catalog = takeCatalog(music, now, used);
    const { size } = used;
    await Promise.all(catalog.releases.map(async (draft, i) => {
      const { base, r } = music.entries[i];
      const folder = releaseFolder(draft.releaseFile);
      if (!isTaken(base)) {
        // Before 2026-12-28 a feed was beside its folder.
        for (const path of [draft.releaseFile, `${folder}.xml`]) {
          const there = await readFeed(`${draft.folderUrl}/${path}`, ask);
          if (there && !there.xml.includes(draft.releaseFeedGuid)) used.add(folder);
        }
        if (used.has(folder)) return;
      }
      const known = new Set(isTaken(base) ? base.songs.map(({ guid }) => guid) : []);
      for (const [n, { guid, mp3Url }] of draft.songs.entries()) {
        const { file } = r.songs[n];
        if (known.has(guid) || !(file instanceof Blob)) continue;
        const there = await ask(mp3Url, { method: 'HEAD', cache: 'no-store' });
        if (there.ok && there.headers.get('x-sha256') !== await sumOf(file)) used.add(mp3Url.slice(draft.folderUrl.length + 1));
      }
    }));
    if (used.size === size) return catalog;
  }
}
