import { useEffect, useRef } from 'react';
import { PERMISSION } from './words';

interface UpdateDialogProps {
  /** Titles of what the apps know already, and of what is new. Both empty: only the artist page changed. */
  changed: string[];
  added: string[];
  signedIn: boolean;
  /** The browser still saves the last change, and the page may not go to Cloudflare before that. */
  wait: boolean;
  yes: () => void;
  no: () => void;
}

const list = (titles: string[]): string => titles.map(title => `“${title}”`).join(', ').replace(/, ([^,]*)$/, ' and $1');

/** After a change: one yes, and MSP does the rest (Chad, 2026-12-28). Without it, the change stays in this browser. */
export function UpdateDialog({ changed, added, signedIn, wait, yes, no }: UpdateDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="drop-confirm" aria-labelledby="drop-confirm" onCancel={event => { event.preventDefault(); no(); }}>
      <h2 id="drop-confirm">Put your changes online?</h2>
      {changed.length > 0 && <p>You changed {list(changed)}.</p>}
      {added.length > 0 && <p>New: {list(added)}.</p>}
      {changed.length + added.length === 0 && <p>You changed the list of your music.</p>}
      <p>If you say yes, MSP does this:</p>
      <ol>
        {!signedIn && <li>It opens Cloudflare, where you sign in.</li>}
        <li>It sends your changes to your Cloudflare storage.</li>
        <li>It tells the music apps to read them.</li>
      </ol>
      {added.length > 0 && <p className="start-hint">{PERMISSION}</p>}
      <div className="drop-confirm-do">
        <button type="button" className="btn btn-primary" disabled={wait} onClick={yes}>Yes, put them online</button>
        <button type="button" className="btn btn-secondary" onClick={no}>Not now</button>
      </div>
    </dialog>
  );
}
