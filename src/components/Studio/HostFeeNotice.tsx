// Names the fee row of the host a release came from, and lets the artist leave
// it out (docs/studio-parity.md, "A copy from a different host"). Nothing
// changes without a press. "Keep the Fee" hides the notice for this release in
// this browser.
import { useState } from 'react';
import { useFeed } from '../../store/feedStore';
import { describeFee, findHostFees, leaveOutHostFees } from '../../utils/studio/hostFees';
import { BetaTag } from '../BetaTag';
import './Studio.css';

const KEPT_KEY = 'msp-studio-kept-fees';

function keptGuids(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEPT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}

export function HostFeeNotice() {
  const { state, dispatch } = useFeed();
  const album = state.feedType === 'video' && state.videoFeed ? state.videoFeed : state.album;
  const guid = album.podcastGuid.trim().toLowerCase();
  const [kept, setKept] = useState<string[]>(keptGuids);
  const [note, setNote] = useState<string | null>(null);
  const fees = findHostFees(album);

  if (state.feedType === 'publisher') return null;
  if (fees.length === 0) return note ? <div className="studio-fee studio-fee-done" role="status">{note}</div> : null;
  if (guid && kept.includes(guid)) return null;

  const trackCount = new Set(fees.flatMap(fee => fee.trackIds)).size;

  const leaveOut = () => {
    const { album: next, keptBlocks } = leaveOutHostFees(album);
    dispatch({ type: state.feedType === 'video' ? 'UPDATE_VIDEO_FEED' : 'UPDATE_ALBUM', payload: { value: next.value, tracks: next.tracks } });
    setNote(
      keptBlocks > 0
        ? `The fee is left out. ${keptBlocks === 1 ? 'One value block has' : `${keptBlocks} value blocks have`} only the fee row, so MSP kept it there: add your own address first.`
        : 'The fee is left out. Your other payees share its part.'
    );
  };

  const keep = () => {
    const next = [...kept.filter(g => g !== guid), guid].slice(-200);
    try {
      localStorage.setItem(KEPT_KEY, JSON.stringify(next));
    } catch {
      // Storage full: the notice comes back on reload, which is harmless.
    }
    setKept(next);
  };

  return (
    <section className="studio-fee beta-field" aria-label="Host fee">
      <p className="studio-fee-title">
        <strong>This release pays a host fee.</strong> <BetaTag />
      </p>
      <ul className="studio-fee-list">
        {fees.map(fee => (
          <li key={`${fee.address}|${fee.name}`}>
            <strong>{describeFee(fee)}</strong>: the row “{fee.name || fee.address}” ({fee.address})
            {fee.inAlbum ? ' in the album value block' : ''}
            {fee.inAlbum && fee.trackIds.length > 0 ? ' and' : ''}
            {fee.trackIds.length > 0 ? ` in ${fee.trackIds.length} track${fee.trackIds.length === 1 ? '' : 's'}` : ''}.
          </li>
        ))}
      </ul>
      <p className="studio-fee-hint">
        The host takes this fee for its service. When the release is not on that host any more, you can leave the fee out.
        {trackCount > 0 ? ' MSP removes it from the album and from each track that has its own value block.' : ''}
      </p>
      <div className="studio-actions">
        <button type="button" className="btn btn-primary btn-small" onClick={leaveOut}>Leave Out the Fee</button>
        <button type="button" className="btn btn-secondary btn-small" onClick={keep}>Keep the Fee</button>
      </div>
    </section>
  );
}
