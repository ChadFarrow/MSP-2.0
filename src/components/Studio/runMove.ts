// Runs a host change that moves.ts planned (docs/studio-parity.md).
//
// On an S3 host, in this order for each release, so an app never reads a feed
// that names a file the host lacks: copy the songs and art, write the feed at
// its new place, write the pointer at the old feed address (folder change),
// then remove the old songs and art.
// What MSP can not write itself goes into one .zip for the artist: the new
// feeds of an "Upload it yourself" host, and every pointer file for an old
// public address.
import type { FileHost, Placement, StudioState } from '../../utils/studio/fileHosts';
import { withHost, withPlacement } from '../../utils/studio/fileHosts';
import type { MovePlan } from '../../utils/studio/moves';
import { copyFile, deleteFile, FEED_CACHE_CONTROL, FEED_CONTENT_TYPE, putFile } from '../../utils/studio/s3Store';
import type { S3Session } from '../../utils/studio/s3Store';
import { zipFiles } from '../../utils/studio/zip';
import type { ZipEntry } from '../../utils/studio/zip';

export interface MoveOutcome {
  /** Files for the artist to upload, or null when MSP wrote everything. */
  zip: Uint8Array | null;
  zipName: string;
  log: string[];
}

function readme(lines: string[]): ZipEntry {
  return { path: 'README.txt', data: new TextEncoder().encode(`${lines.join('\n')}\n`) };
}

export async function runMove(
  plan: MovePlan,
  oldHost: FileHost,
  session: S3Session | null,
  onLog: (line: string) => void,
  publicAcl = false
): Promise<MoveOutcome> {
  const log: string[] = [];
  const say = (line: string) => {
    log.push(line);
    onLog(line);
  };
  const enc = new TextEncoder();
  const newFeeds: ZipEntry[] = [];
  const pointers: ZipEntry[] = [];
  const moveList: string[] = [];
  const onS3 = oldHost.kind === 's3';
  if (onS3 && !session) throw new Error('Enter the key of this host first.');

  for (const release of plan.releases) {
    if (!release.feedXml || !release.pointerXml) throw new Error(`MSP has no copy of “${release.title}” in this browser.`);
    if (onS3 && session) {
      for (const copy of release.copies) {
        if (copy.role === 'feed') continue;
        await copyFile(session, copy.fromKey, copy.toKey, publicAcl);
        say(`Copied ${copy.fromKey} to ${copy.toKey}`);
      }
      await putFile(session, release.feedKey, release.feedXml, FEED_CONTENT_TYPE, FEED_CACHE_CONTROL, publicAcl);
      say(`Wrote the feed ${release.feedKey}`);
      if (plan.pointersOnHost) {
        await putFile(session, release.pointerKey, release.pointerXml, FEED_CONTENT_TYPE, FEED_CACHE_CONTROL, publicAcl);
        say(`Wrote the pointer file at ${release.pointerKey}`);
      }
      for (const key of release.removeKeys) {
        await deleteFile(session, key);
        say(`Removed the old copy ${key}`);
      }
    } else {
      newFeeds.push({ path: release.feedKey, data: enc.encode(release.feedXml) });
      for (const copy of release.copies) {
        if (copy.role !== 'feed') moveList.push(`  ${copy.fromKey}  ->  ${copy.toKey}`);
      }
    }
    if (!onS3 || !plan.pointersOnHost) {
      pointers.push({ path: release.pointerKey, data: enc.encode(release.pointerXml) });
    }
  }

  if (newFeeds.length === 0 && pointers.length === 0) return { zip: null, zipName: '', log };

  // One root when everything goes to one address; two folders when the pointers go to the old one.
  const twoPlaces = newFeeds.length > 0 && !plan.pointersOnHost;
  const entries: ZipEntry[] = [];
  const text: string[] = ['Files from MSP for the change of your file host.', ''];
  if (newFeeds.length > 0) {
    const at = twoPlaces ? 'new-address/' : '';
    entries.push(...newFeeds.map(entry => ({ ...entry, path: at + entry.path })));
    text.push(`${twoPlaces ? 'new-address/: upload' : 'Upload'} these feed files at ${plan.host.publicBaseUrl}, in the same folders.`);
  }
  if (pointers.length > 0) {
    const at = twoPlaces ? 'old-address/' : '';
    const seen = new Set(entries.map(e => e.path));
    entries.push(...pointers.filter(p => !seen.has(at + p.path)).map(entry => ({ ...entry, path: at + entry.path })));
    text.push(
      plan.pointersOnHost
        ? 'Upload each pointer file at its old place, over the old feed file. It tells podcast apps the new address.'
        : `${twoPlaces ? 'old-address/: upload' : 'Upload'} these pointer files at the old address ${oldHost.publicBaseUrl}, in the same folders. They tell podcast apps the new address.`
    );
  }
  if (moveList.length > 0) {
    text.push('', 'Then move your songs and art on the host:', ...moveList, '', 'When you are done, open File hosts in MSP and use Check the Addresses.');
  }
  entries.push(readme(text));
  const zip = zipFiles(entries);
  say(`Made a .zip file with ${entries.length - 1} files for you to upload.`);
  return { zip, zipName: `${plan.host.name.replace(/[^a-z0-9-]+/gi, '-').toLowerCase() || 'file-host'}-move.zip`, log };
}

/** The studio state after a move: the host changed, each release with its new feed and the moved address. */
export function applyMove(state: StudioState, plan: MovePlan, placements: Placement[], now: Date): StudioState {
  let next = withHost(state, plan.host);
  for (const placement of placements) {
    const release = plan.releases.find(r => r.podcastGuid === placement.podcastGuid);
    if (!release?.album || !release.feedXml) continue;
    next = withPlacement(next, {
      ...placement,
      album: release.album,
      lastFeedXml: release.feedXml,
      lastWrittenAt: now.toISOString(),
      moves: [...(placement.moves ?? []), { from: release.oldFeedUrl, to: release.newFeedUrl, at: now.toISOString() }],
    });
  }
  return next;
}
