// File hosts and the releases placed on them (docs/studio-parity.md).
//
// A file host is where the artist's files live: an S3-type bucket MSP writes
// to, or a folder that the artist uploads by hand ("Upload it yourself"). A
// placement is one release on one host: its folders, its files and the feed
// MSP last wrote there. Both live in this browser's localStorage, outside the
// feed state: they are facts about the artist's hosts, not part of a feed, and
// they hold no key. An S3 key is asked for each session and kept in memory only.
//
// Pure apart from loadStudio()/saveStudio(), which take the Storage to use.
import type { Album } from '../../types/feed';
import type { FolderLayout } from './layout';
import { feedFilePath, joinPath, releaseFolderPath } from './layout';
import type { AddressTarget } from './addressCheck';
import { feedLastBuildDate } from './feedOutput';

export type HostKind = 'manual' | 's3';

export interface S3Place {
  /** Preset id from bucketProviders.ts ("r2", "aws", "custom", …). */
  provider: string;
  /** S3 API origin, no path. */
  endpoint: string;
  bucket: string;
  region: string;
  addressing?: 'path' | 'virtual';
}

export interface FileHost {
  id: string;
  name: string;
  kind: HostKind;
  /** Where apps read the host's top folder. Always ends with "/". */
  publicBaseUrl: string;
  /** A folder under the public base (and the bucket root) for MSP's files: "" or "music/releases". */
  folder: string;
  layout: FolderLayout;
  s3?: S3Place;
  /** Public addresses this host had before, newest last. */
  earlierBaseUrls?: string[];
}

export type PlacedRole = 'feed' | 'audio' | 'image';

export interface PlacedFile {
  /** Relative to the host's folder: "sara-jade/my-album/01-first-song.mp3". */
  path: string;
  role: PlacedRole;
  trackId?: string;
  size?: number;
  type?: string;
}

/** A feed address that moved, and the pointer file MSP gave for it. */
export interface MovedAddress {
  from: string;
  to: string;
  at: string;
}

export interface Placement {
  /** The release's podcast:guid. One placement per release. */
  podcastGuid: string;
  hostId: string;
  title: string;
  artistFolder: string;
  releaseFolder: string;
  files: PlacedFile[];
  /** The release as MSP last wrote it, for a move of a release that is not open. */
  album?: Album;
  /** The exact feed text MSP last wrote, for the "changed outside" check. */
  lastFeedXml?: string;
  lastWrittenAt?: string;
  moves?: MovedAddress[];
}

export interface StudioState {
  hosts: FileHost[];
  placements: Placement[];
}

export const STUDIO_STORAGE_KEY = 'msp-studio-file-hosts';
/** localStorage is shared with the drafts (~5 MB), so the oldest placements go first past this. */
export const PLACEMENT_LIMIT = 40;

export const emptyStudio = (): StudioState => ({ hosts: [], placements: [] });

export function loadStudio(storage: Pick<Storage, 'getItem'>): StudioState {
  try {
    const raw = storage.getItem(STUDIO_STORAGE_KEY);
    if (!raw) return emptyStudio();
    const parsed = JSON.parse(raw) as Partial<StudioState>;
    return {
      hosts: Array.isArray(parsed.hosts) ? parsed.hosts.filter(isHost) : [],
      placements: Array.isArray(parsed.placements) ? parsed.placements.filter(isPlacement) : [],
    };
  } catch {
    return emptyStudio();
  }
}

export function saveStudio(storage: Pick<Storage, 'setItem'>, state: StudioState): void {
  storage.setItem(STUDIO_STORAGE_KEY, JSON.stringify(state));
}

function isHost(value: unknown): value is FileHost {
  const host = value as FileHost;
  return !!host && typeof host.id === 'string' && typeof host.publicBaseUrl === 'string' && (host.kind === 'manual' || host.kind === 's3');
}

function isPlacement(value: unknown): value is Placement {
  const placement = value as Placement;
  return !!placement && typeof placement.podcastGuid === 'string' && typeof placement.hostId === 'string' && Array.isArray(placement.files);
}

export function newHostId(): string {
  return `host-${crypto.randomUUID()}`;
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * Read a public address the artist types. https only; a development build also
 * takes http://127.0.0.1 and http://localhost, for the local test host.
 */
export function parseBaseUrl(input: string, allowLocal: boolean): { ok: true; url: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, error: 'Type the public address of the host. It starts with https://.' };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, error: 'The public address has no user name, ? or # part.' };
  }
  const local = allowLocal && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (!local && url.protocol !== 'https:') return { ok: false, error: 'The public address must start with https://.' };
  const path = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  return { ok: true, url: `${url.origin}${path}` };
}

/** A folder the artist types: "/Music/Releases/" → "music/releases". Each part goes through the same rule as a name. */
export function normalizeFolder(input: string): string {
  return input
    .split('/')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => part.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, ''))
    .filter(Boolean)
    .join('/');
}

/** The object key of a placed file: the host's folder, then the path. */
export function objectKey(host: Pick<FileHost, 'folder'>, path: string): string {
  return joinPath(host.folder, path);
}

/** The public address of a placed file. Each segment is encoded, so a name can not break the address. */
export function publicUrl(host: Pick<FileHost, 'publicBaseUrl' | 'folder'>, path: string, baseUrl = host.publicBaseUrl): string {
  return baseUrl + objectKey(host, path).split('/').map(encodeURIComponent).join('/');
}

export function placementFolder(host: Pick<FileHost, 'layout'>, placement: Pick<Placement, 'artistFolder' | 'releaseFolder'>): string {
  return releaseFolderPath(host.layout, placement.artistFolder, placement.releaseFolder);
}

export function placementFeedPath(host: Pick<FileHost, 'layout'>, placement: Pick<Placement, 'artistFolder' | 'releaseFolder'>): string {
  return feedFilePath(host.layout, placement.artistFolder, placement.releaseFolder);
}

export function feedUrlOf(host: FileHost, placement: Placement): string {
  const feed = placement.files.find(file => file.role === 'feed');
  return publicUrl(host, feed?.path ?? placementFeedPath(host, placement));
}

export function findPlacement(state: StudioState, podcastGuid: string): Placement | undefined {
  const key = podcastGuid.trim().toLowerCase();
  return key ? state.placements.find(p => p.podcastGuid.trim().toLowerCase() === key) : undefined;
}

/** The state with this placement in it (replacing the one with the same podcast:guid), newest last. */
export function withPlacement(state: StudioState, placement: Placement): StudioState {
  const key = placement.podcastGuid.trim().toLowerCase();
  const others = state.placements.filter(p => p.podcastGuid.trim().toLowerCase() !== key);
  const placements = [...others, placement];
  return { ...state, placements: placements.slice(-PLACEMENT_LIMIT) };
}

export function withHost(state: StudioState, host: FileHost): StudioState {
  const exists = state.hosts.some(h => h.id === host.id);
  return { ...state, hosts: exists ? state.hosts.map(h => (h.id === host.id ? host : h)) : [...state.hosts, host] };
}

export function placementsOn(state: StudioState, hostId: string): Placement[] {
  return state.placements.filter(p => p.hostId === hostId);
}

/** Every placed file of these releases, for "Check the Addresses". */
export function addressTargets(host: FileHost, placements: Placement[]): AddressTarget[] {
  return placements.flatMap(placement =>
    placement.files.map(file => {
      const target: AddressTarget = { url: publicUrl(host, file.path), role: file.role, size: file.size };
      if (file.role === 'feed') {
        target.podcastGuid = placement.podcastGuid;
        const date = placement.lastFeedXml ? feedLastBuildDate(placement.lastFeedXml) : null;
        if (date) target.lastBuildDate = date.toUTCString();
      }
      return target;
    })
  );
}
