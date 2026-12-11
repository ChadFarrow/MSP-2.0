// Shared by the "My storage" window and the album's upload section.
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Album } from '../../types/feed';
import { getSession, loadStoredBucket, subscribeSession } from '../../utils/bucketKeys';
import type { StoredBucket } from '../../utils/bucketKeys';

/** The album's files look like they live in a bucket (a self link, or r2.dev media), so a missing key means a new computer. */
export function looksBucketHosted(album: Album): boolean {
  const raw = album.unknownChannelElements?.['atom:link'];
  const links = raw ? (Array.isArray(raw) ? raw : [raw]) : [];
  const hasSelf = links.some(l => typeof l === 'object' && l !== null && (l as Record<string, unknown>)['@_rel'] === 'self');
  const onR2Dev = [album.imageUrl, ...album.tracks.map(t => t.enclosureUrl)].some(url => {
    try {
      return !!url && new URL(url).hostname.endsWith('.r2.dev');
    } catch {
      return false;
    }
  });
  return hasSelf || onR2Dev;
}

// The window can open twice (menu and album section), and a forget of a locked
// key changes no session: this counter tells every reader to read the key again.
let storedVersion = 0;
const storedListeners = new Set<() => void>();
function subscribeStored(listener: () => void) {
  storedListeners.add(listener);
  return () => { storedListeners.delete(listener); };
}
const getStoredVersion = () => storedVersion;

/** Call after the saved key was written or deleted. */
export function storedBucketChanged() {
  storedVersion += 1;
  storedListeners.forEach(listener => listener());
}

/** The saved (locked) key of this browser; undefined while it loads. Read again when the session or the saved key changes. */
export function useStoredBucket(): StoredBucket | null | undefined {
  const session = useSyncExternalStore(subscribeSession, getSession, getSession);
  const version = useSyncExternalStore(subscribeStored, getStoredVersion, getStoredVersion);
  const [stored, setStored] = useState<StoredBucket | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadStoredBucket().then(record => { if (live) setStored(record); }, () => { if (live) setStored(null); });
    return () => { live = false; };
  }, [session, version]);
  return stored;
}
