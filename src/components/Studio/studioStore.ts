// The browser side of "Studio's way" (docs/studio-parity.md): the hosts and
// placements in localStorage, the S3 keys in memory, and which File hosts
// view is open. A tiny external store, so the menu item in App.tsx, the
// File hosts window and the editor section share one state without a new
// React context in a fork-diverged file.
import { useSyncExternalStore } from 'react';
import { emptyStudio, loadStudio, saveStudio } from '../../utils/studio/fileHosts';
import type { StudioState } from '../../utils/studio/fileHosts';
import type { S3Session } from '../../utils/studio/s3Store';

export type FileHostsView =
  | { name: 'closed' }
  | { name: 'list' }
  | { name: 'add' }
  | { name: 'key'; hostId: string }
  | { name: 'settings'; hostId: string };

interface Snapshot {
  studio: StudioState;
  view: FileHostsView;
  /** Host ids with a key in this tab. The keys themselves never enter React state. */
  unlocked: ReadonlySet<string>;
}

const listeners = new Set<() => void>();
const sessions = new Map<string, S3Session>();
let snapshot: Snapshot | null = null;

function current(): Snapshot {
  if (!snapshot) {
    let studio = emptyStudio();
    try {
      studio = loadStudio(window.localStorage);
    } catch {
      // No storage (private mode): the hosts live for this tab only.
    }
    snapshot = { studio, view: { name: 'closed' }, unlocked: new Set() };
  }
  return snapshot;
}

function publish(next: Snapshot): void {
  snapshot = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useStudioSnapshot(): Snapshot {
  return useSyncExternalStore(subscribe, current, current);
}

export function getStudio(): StudioState {
  return current().studio;
}

export function updateStudio(change: (state: StudioState) => StudioState): StudioState {
  const studio = change(current().studio);
  try {
    saveStudio(window.localStorage, studio);
  } catch {
    // Storage full or blocked: keep the change for this tab.
  }
  publish({ ...current(), studio });
  return studio;
}

export function openFileHosts(view: FileHostsView = { name: 'list' }): void {
  publish({ ...current(), view });
}

export function closeFileHosts(): void {
  publish({ ...current(), view: { name: 'closed' } });
}

/** The S3 session of a host, when its key was entered in this tab. */
export function s3SessionFor(hostId: string): S3Session | null {
  return sessions.get(hostId) ?? null;
}

export function unlockHost(hostId: string, session: S3Session): void {
  sessions.set(hostId, session);
  publish({ ...current(), unlocked: new Set(sessions.keys()) });
}

export function lockHost(hostId: string): void {
  sessions.delete(hostId);
  publish({ ...current(), unlocked: new Set(sessions.keys()) });
}
