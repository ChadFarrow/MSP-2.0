import './move.css';

const mspLogo = '/msp-logo-192.png';

/**
 * The page after Finished in the move tour. Like the first page: the editor is gone, and there is only a
 * short ask. A placeholder for now: the Podcast Index step comes next (Chad, 2026-12-06).
 */
export function MoveFinishPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="move-page">
      <header className="move-header">
        <img src={mspLogo} alt="" className="move-logo" width={40} height={40} />
        <h1>Your feed is ready</h1>
      </header>
      <main className="move-main">
        <p className="move-lead">
          Everything that pointed to your old host is fixed. Next, you tell Podcast Index about your feed. That
          step is coming soon.
        </p>
        <button type="button" className="btn btn-secondary" onClick={onBack}>Back to your feed</button>
      </main>
    </div>
  );
}
