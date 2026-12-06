import { useMemo, useState } from 'react';
import type { Album } from '../types/feed';
import { moveChecks } from '../utils/moveTour';
import '../pages/move.css';

const HINTS: Record<string, string> = {
  artist: 'Take "Wavlake" out of the name.',
  website: 'Use your own site.',
  ownerName: 'Use your own name.',
  ownerEmail: 'Use your own email.',
  payment: 'Remove the Wavlake split.',
  audio: 'Host the files yourself.',
  art: 'Host the art yourself.'
};

/** The move tour's list of what in the feed still points to Wavlake. Reads the live feed. */
export function MoveChecklist({ album }: { album: Album }) {
  const checks = useMemo(() => moveChecks(album), [album]);
  const [open, setOpen] = useState(false);
  const left = checks.filter(c => !c.done).length;
  const labelOf = (c: (typeof checks)[number]) => `${c.label}${!c.done && c.count ? ` (${c.count})` : ''}`;
  return (
    <section className="move-checklist" aria-label="Moving from Wavlake">
      <div className="move-checklist-head">
        <h2 className="move-checklist-title">Moving from Wavlake</h2>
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
