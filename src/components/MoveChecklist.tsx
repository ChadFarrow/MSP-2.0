import { useMemo } from 'react';
import type { Album } from '../types/feed';
import { moveChecks } from '../utils/moveTour';
import '../pages/move.css';

const HINTS: Record<string, string> = {
  artist: 'Remove "(Wavlake)" from the name.',
  website: 'Use your own site.',
  ownerEmail: 'Use your own email.',
  payment: 'Remove the Wavlake split.',
  audio: 'Host the files yourself.',
  art: 'Host the art yourself.'
};

/** The move tour's list of what in the feed still points to Wavlake. Reads the live feed. */
export function MoveChecklist({ album }: { album: Album }) {
  const checks = useMemo(() => moveChecks(album), [album]);
  const left = checks.filter(c => !c.done).length;
  return (
    <section className="move-checklist" aria-label="Moving from Wavlake">
      <h2 className="move-checklist-title">Moving from Wavlake</h2>
      <p className="move-checklist-sum">
        {left === 0 ? 'Nothing in this feed points to Wavlake now.' : `${left} of ${checks.length} still point to Wavlake.`}
      </p>
      <ul className="move-checklist-list">
        {checks.map(c => (
          <li key={c.id} className={c.done ? 'move-check move-check-done' : 'move-check move-check-todo'}>
            <span className="move-check-mark" aria-hidden="true">{c.done ? '✓' : '!'}</span>
            <span className="move-check-text">
              <span className="move-check-label">
                {c.label}
                {!c.done && c.count ? ` (${c.count})` : ''}
              </span>
              <span className="move-check-state">{c.done ? 'Done' : HINTS[c.id]}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
