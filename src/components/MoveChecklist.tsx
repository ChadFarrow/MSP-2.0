import { useMemo, useState } from 'react';
import type { Album } from '../types/feed';
import { moveChecks, type MoveHost } from '../utils/moveTour';
import '../pages/move.css';

const hints = (label: string): Record<string, string> => ({
  artist: `Take "${label}" out of the name.`,
  website: 'Use your own site.',
  ownerName: 'Use your own name.',
  ownerEmail: 'Use your own email.',
  payment: `Remove the ${label} split.`,
  audio: 'Host the files yourself.',
  art: 'Host the art yourself.'
});

/**
 * The move tour's list of what in the feed still points to the host that the feed is leaving. Reads the
 * live feed. `host` is null for a self-hosted feed: there is nothing to move off. The Finished button stays
 * grey until every item is done, then it leads to the next page (Chad, 2026-12-06).
 */
export function MoveChecklist({ album, host, onFinish }: { album: Album; host: MoveHost | null; onFinish: () => void }) {
  const checks = useMemo(() => (host ? moveChecks(album, host) : []), [album, host]);
  const HINTS = hints(host?.label ?? '');
  const [open, setOpen] = useState(false);
  const left = checks.filter(c => !c.done).length;
  const labelOf = (c: (typeof checks)[number]) => `${c.label}${!c.done && c.count ? ` (${c.count})` : ''}`;
  if (!host) {
    return (
      <section className="move-checklist" aria-label="Self-hosted feed">
        <div className="move-checklist-head">
          <h2 className="move-checklist-title">Self-hosted feed</h2>
          <span className="move-checklist-sum">Nothing to move off</span>
        </div>
      </section>
    );
  }
  return (
    <section className="move-checklist" aria-label={`Moving from ${host.label}`}>
      <div className="move-checklist-head">
        <h2 className="move-checklist-title">Moving from {host.label}</h2>
        <span className="move-checklist-sum">{left === 0 ? 'All done' : `${left} to change`}</span>
        <button type="button" className="move-checklist-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {open ? 'Hide' : 'Details'}
        </button>
      </div>
      <ul className="move-chips">
        {checks.map(c => (
          <li key={c.id} className={c.done ? 'move-chip move-chip-done' : 'move-chip move-chip-todo'}>
            <span aria-hidden="true">{c.done ? '✓' : '!'}</span> {labelOf(c)}
            <span className="move-sr">{c.done ? ': done' : ': to change'}</span>
          </li>
        ))}
        <li className="move-chips-finish">
          <button type="button" className="btn btn-primary move-finish-btn" disabled={left > 0} onClick={onFinish}>
            Finished
            {left > 0 && <span className="move-sr">: fix the orange items to finish</span>}
          </button>
        </li>
      </ul>
      {open && (
        <ul className="move-checklist-list">
          {checks.map(c => (
            <li key={c.id} className={c.done ? 'move-check move-check-done' : 'move-check move-check-todo'}>
              <span className="move-check-text">
                <span className="move-check-label">{labelOf(c)}</span>
                <span className="move-check-state">{c.done ? 'Done' : c.note ?? HINTS[c.id]}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
