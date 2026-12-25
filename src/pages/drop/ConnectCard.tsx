import type { StorageLink } from './useStorage';

interface ConnectCardProps {
  link: StorageLink;
  /** The address of the storage that MSP made before, or ''. */
  address: string;
  /** The browser holds the music while the artist is at Cloudflare. */
  kept: boolean;
}

/** Sign in at Cloudflare. MSP then makes the storage in the artist's account. */
export function ConnectCard({ link: { client, busy, problem, storage, connect }, address, kept }: ConnectCardProps) {
  if (busy === 'making') {
    return (
      <section className="start-card drop-again" role="status">
        <h2>MSP makes your storage…</h2>
        <progress className="drop-bar" aria-label="MSP makes your storage" />
        <p>This takes some seconds. Leave this page open.</p>
      </section>
    );
  }
  return (
    <section className="start-card drop-again">
      <h2>{address ? 'Your storage is ready' : 'Connect your storage'}</h2>
      {address ? <p>Its address is <code>{address}</code>. It is free, for a test with one song. For all your music you need a domain of your own.</p> : (
        <>
          <ol className="drop-plain">
            <li>Do you have a Cloudflare account with R2 turned on? If not, <a href="/start/r2" target="_blank" rel="noopener noreferrer">the guide shows how</a>. You do this only once. After that, you only sign in.</li>
            <li>Choose “Connect Cloudflare”, and sign in there.</li>
            <li>Choose “Authorize”. Cloudflare then brings you back to this page.</li>
          </ol>
          <p>The first 10 GB are free. Cloudflare still asks for a way to pay, such as a card or PayPal, but you pay only when you use more than that.</p>
          <p>You first get a free address, for a test with one song. For all your music you need a domain of your own.</p>
        </>
      )}
      {problem && <p className="start-error" role="alert">{problem}</p>}
      {!kept && <p className="start-error">This browser cannot keep your songs while you are at Cloudflare. Use another browser, or a window that is not private.</p>}
      <button type="button" className={`btn ${address ? 'btn-secondary' : 'btn-primary'}`} disabled={!client || !kept || busy !== null} onClick={connect}>
        {busy ? 'Opening Cloudflare…' : address || storage ? 'Connect again' : 'Connect Cloudflare'}
      </button>
      <details className="drop-less">
        <summary>What may MSP do in my account?</summary>
        <p>Cloudflare says that MSP may change your storage and your programs. MSP makes only two things, both with the name <code>msp-music</code>: one place for your files, and one small program that shows them to the music apps.</p>
        <p>MSP ends the sign-in when both are made. It keeps no password and no key of your account. Only this page can upload, for 12 hours at most.</p>
      </details>
    </section>
  );
}
