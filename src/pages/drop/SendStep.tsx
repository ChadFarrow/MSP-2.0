import { isFreeAddress, type Sending } from '../../utils/cloudStorage';
import type { StorageLink } from './useStorage';
import { megabytes, PERMISSION } from './words';

export interface SendState extends Sending {
  files: { label: string; size: number }[];
}

interface SendStepProps {
  address: string;
  link: StorageLink;
  kept: boolean;
  /** Set while MSP sends. */
  sending: SendState | null;
  sent: boolean;
  /** Set when there are more songs than the free address takes: the page where the artist can take songs out. */
  tooMany: string | null;
  disabled: boolean;
  problem: string;
  send: () => void;
  copy: () => void;
  copyBusy: boolean;
}

const percent = (part: number): string => `${Math.floor(part * 100)}%`;

/** The files go from the browser into the artist's own storage, with a bar that shows how far it is. */
export function SendStep({ address, link, kept, sending, sent, tooMany, disabled, problem, send, copy, copyBusy }: SendStepProps) {
  const total = sending?.files.reduce((sum, { size }) => sum + size, 0) ?? 0;
  return (
    <li>
      <h2>Send your music to your storage</h2>
      <p>Its address is <code>{address}</code>. {!sending && <a href="#place">Change it</a>}</p>
      {!sending && tooMany && (
        <div className="start-note" role="status">
          <p><strong>This free address is for a test with one song.</strong> For all your music you need a domain of your own. Did you buy one? <a href="#place">Connect it here</a>.</p>
          <p>To test it now, first keep a copy of your work below. Then <a href={tooMany}>take out all songs but one</a>.</p>
        </div>
      )}
      {!sending && !tooMany && <p className="start-hint">{PERMISSION}</p>}
      {!sending && !tooMany && (link.storage ? (
        <button type="button" className={`btn ${sent ? 'btn-secondary' : 'btn-primary'}`} disabled={disabled} onClick={send}>{sent ? 'Send it again' : 'Send my music'}</button>
      ) : (
        <>
          <p>{sent ? 'To send a change, first sign in to Cloudflare.' : 'First sign in to Cloudflare, because MSP does not keep your sign-in. Cloudflare does not ask for your password if you are still signed in there.'}</p>
          <button type="button" className={`btn ${sent ? 'btn-secondary' : 'btn-primary'}`} disabled={disabled || !link.client || !kept || link.busy !== null} onClick={() => link.connect(isFreeAddress(address) ? '' : new URL(address).hostname)}>{link.busy ? 'Opening Cloudflare…' : 'Sign in to Cloudflare'}</button>
        </>
      ))}
      {sending && (
        <div className="drop-sending">
          <p className="drop-busy" role="status">{sending.now === null ? 'Cloudflare makes your address…' : `Sending your music: file ${sending.now + 1} of ${sending.files.length}`}</p>
          {sending.now === null ? <progress className="drop-bar" aria-label="Cloudflare makes your address" /> : <progress className="drop-bar" aria-label="All files" value={sending.all} max={1} />}
          <p>{sending.now === null ? 'The first time, this takes some minutes. MSP then sends your songs by itself.' : `${percent(sending.all)} of ${megabytes(total)}.`} Leave this page open.</p>
          <ul className="drop-checks">
            {sending.files.map(({ label }, i) => {
              const now = sending.now ?? -1;
              const ready = i < now || (i === now && sending.part === 1);
              return (
                <li key={`${i} ${label}`} className={ready ? 'drop-check-ok' : undefined}>
                  <span aria-hidden="true">{ready ? '✓' : '…'}</span>
                  <div>{label}{i === now && !ready ? `: ${percent(sending.part)}` : ready ? <span className="start-sr">: sent</span> : null}</div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {sent && !sending && <p className="start-ok" role="status">✓ Your music is in your storage.</p>}
      {problem && <p className="start-error" role="alert">{problem}</p>}
      <details className="drop-less" open={tooMany !== null}>
        <summary>Keep a copy on your computer</summary>
        <p>One ZIP file with all your music. MSP opens it again, also on another computer.</p>
        <button type="button" className="btn btn-secondary" disabled={disabled || copyBusy} onClick={copy}>{copyBusy ? 'Making your ZIP file…' : 'Download the ZIP file'}</button>
      </details>
    </li>
  );
}
