import { isFreeAddress } from '../../utils/cloudStorage';
import { TextField } from '../start/fields';
import type { Kept } from './useMusic';
import type { StorageLink } from './useStorage';

interface ConnectCardProps {
  link: StorageLink;
  /** The address of the storage that MSP made before, or ''. */
  address: string;
  /** The browser holds the music while the artist is at Cloudflare. */
  kept: Kept;
}

/** Sign in at Cloudflare. MSP then makes the storage in the artist's account. */
export function ConnectCard({ link: { client, busy, problem, storage, domain, setDomain, connect }, address, kept }: ConnectCardProps) {
  /** On the artist's own domain. */
  const own = address !== '' && !isFreeAddress(address);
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
      {own ? <p>Its address is <code>{address}</code>, on your own domain. All your music can live there.</p> : address ? (
        <>
          <p>Its address is <code>{address}</code>. It is free, for a test with one song. For all your music you need a domain of your own.</p>
          <p><strong>Did you buy a domain?</strong> Type it here, and connect again. What is in your storage stays there.</p>
        </>
      ) : (
        <>
          <ol className="drop-plain">
            <li>Do you have a Cloudflare account with R2 turned on, and a domain there? If not, <a href="/start/r2" target="_blank" rel="noopener noreferrer">the guide shows how</a>. You do this only once. After that, you only sign in.</li>
            <li>Type your domain below.</li>
            <li>Choose “Connect Cloudflare”, and sign in there.</li>
            <li>Choose “Authorize”. Cloudflare then brings you back to this page.</li>
          </ol>
          <p>The first 10 GB are free. Cloudflare still asks for a way to pay, such as a card or PayPal, but you pay only when you use more than that.</p>
        </>
      )}
      {!own && (
        <TextField name="domain" label="Your domain at Cloudflare" kind="url" optional value={domain} placeholder="yourband.com" onChange={setDomain}
          hint={<>MSP puts your music at <code>music.yourband.com</code>, and changes nothing else on your domain.{!address && ' No domain yet? Leave this empty. You then get a free address, for a test with one song.'}</>} />
      )}
      {problem && <p className="start-error" role="alert">{problem}</p>}
      {kept === 'no' && <p className="start-error">This browser cannot keep your songs while you are at Cloudflare. Use another browser, or a window that is not private.</p>}
      <button type="button" className={`btn ${address ? 'btn-secondary' : 'btn-primary'}`} disabled={!client || kept !== 'yes' || busy !== null} onClick={() => connect(own ? new URL(address).hostname : undefined)}>
        {busy ? 'Opening Cloudflare…' : address || storage ? 'Connect again' : 'Connect Cloudflare'}
      </button>
      <details className="drop-less">
        <summary>What may MSP do in my account?</summary>
        <p>Cloudflare says that MSP may change your storage and your programs. MSP makes only two things, both with the name <code>msp-music</code>: one place for your files, and one small program that shows them to the music apps. If you type a domain, MSP adds one new address to it. A name that is in use stays as it is.</p>
        <p>MSP ends the sign-in when both are made. It keeps no password and no key of your account. Only this page can upload, for 12 hours at most.</p>
      </details>
    </section>
  );
}
