// A change of a file host's folder or public address (docs/studio-parity.md).
//
// Studio (rc.41): "When you change the folder of a file host, Studio copies the
// files of its feeds to the new folder. Then it removes the old copies. When
// you change the public address, Studio writes each feed again with the new
// address. It also gives a pointer file for each earlier address, for you to
// upload there."
//
// MSP plans the same here, as data; the File hosts page runs the plan.
// - A folder change copies every placed file to the new folder, writes each
//   feed with its new addresses, writes a pointer file at each old feed
//   address (that address is on the same host, so MSP can write it there), and
//   removes the old songs and art. The old feed file stays: it is the pointer.
// - A public address change moves no file. Each feed is written again with the
//   new addresses, and the pointer files are given to the artist to upload at
//   the old address: MSP can not know that the old address still reaches this
//   host, and writing a pointer over the new feed would break it.
// - Both feed and track GUIDs stay. A move is the same release at a new place.
//
// Pure and node-safe.
import type { Album } from '../../types/feed';
import type { FileHost, Placement, PlacedRole } from './fileHosts';
import { feedUrlOf, objectKey, publicUrl } from './fileHosts';
import { buildHostFeedXml, buildPointerFeedXml, rewriteAddresses } from './feedOutput';

export interface HostChange {
  folder?: string;
  publicBaseUrl?: string;
}

export interface FileCopy {
  role: PlacedRole;
  fromKey: string;
  toKey: string;
}

export interface PlannedRelease {
  podcastGuid: string;
  title: string;
  oldFeedUrl: string;
  newFeedUrl: string;
  /** Object keys, for a host MSP writes to (empty when only the address changes). */
  copies: FileCopy[];
  /** The release with its new addresses, or null when this browser has no copy of it. */
  album: Album | null;
  /** The feed at its new place. */
  feedXml: string | null;
  feedKey: string;
  /** The pointer file for the old feed address. */
  pointerXml: string | null;
  /** Where the pointer goes: an object key on this host (folder change) or a path under the old public address. */
  pointerKey: string;
  /** Old songs and art to remove after the copy (a folder change on a host MSP writes to). */
  removeKeys: string[];
}

export interface MovePlan {
  kind: 'folder' | 'address' | 'both' | 'none';
  host: FileHost;
  /** True: MSP writes each pointer on this host. False: the artist uploads each pointer at the old address. */
  pointersOnHost: boolean;
  /** Every old file address and its new one. */
  moved: Map<string, string>;
  releases: PlannedRelease[];
}

export function planHostChange(host: FileHost, placements: Placement[], change: HostChange, now: Date): MovePlan {
  const next: FileHost = {
    ...host,
    folder: change.folder ?? host.folder,
    publicBaseUrl: change.publicBaseUrl ?? host.publicBaseUrl,
  };
  const folderChanged = next.folder !== host.folder;
  const addressChanged = next.publicBaseUrl !== host.publicBaseUrl;
  if (addressChanged) {
    next.earlierBaseUrls = [...(host.earlierBaseUrls ?? []).filter(url => url !== host.publicBaseUrl), host.publicBaseUrl];
  }
  const kind = folderChanged && addressChanged ? 'both' : folderChanged ? 'folder' : addressChanged ? 'address' : 'none';

  const moved = new Map<string, string>();
  for (const placement of placements) {
    for (const file of placement.files) moved.set(publicUrl(host, file.path), publicUrl(next, file.path));
  }

  const pointersOnHost = kind === 'folder';
  const releases = placements.map((placement): PlannedRelease => {
    const oldFeedUrl = feedUrlOf(host, placement);
    const newFeedUrl = feedUrlOf(next, placement);
    const feedFile = placement.files.find(file => file.role === 'feed');
    const feedPath = feedFile?.path ?? '';
    const copies: FileCopy[] = folderChanged
      ? placement.files.map(file => ({ role: file.role, fromKey: objectKey(host, file.path), toKey: objectKey(next, file.path) }))
      : [];
    const album = placement.album ? rewriteAddresses(placement.album, moved) : null;
    const built = album && kind !== 'none' ? buildHostFeedXml(album, newFeedUrl, now) : null;
    return {
      podcastGuid: placement.podcastGuid,
      title: placement.title,
      oldFeedUrl,
      newFeedUrl,
      copies,
      album: built?.album ?? album,
      feedXml: built?.xml ?? null,
      feedKey: objectKey(next, feedPath),
      pointerXml: built ? buildPointerFeedXml(built.album, oldFeedUrl, newFeedUrl, now) : null,
      pointerKey: objectKey(host, feedPath),
      removeKeys: folderChanged ? placement.files.filter(file => file.role !== 'feed').map(file => objectKey(host, file.path)) : [],
    };
  });

  return { kind, host: next, pointersOnHost, moved, releases };
}
