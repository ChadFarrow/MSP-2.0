import { isFreeAddress, R2_OFF } from '../../utils/cloudStorage';
import { TextField } from '../start/fields';
import type { Kept } from './useMusic';
import type { StorageLink } from './useStorage';

interface ConnectCardProps {
  link: StorageLink;
  /** The address of the storage that MSP made before, or ''. */
  address: string;
  /** The browser holds the music while the artist is at Cloudflare. */
  kept: Kept;
  /** They only come back: MSP finds the address by itself. */
  back: boolean;
}

/** Sign in at Cloudflare. MSP then makes the storage in the artist's account. */
export function ConnectCard({ link: { client, busy, problem, storage, domain, setDomain, connect }, address, kept, back }: ConnectCardProps) {
  /** On the artist's own domain. */
  const own = address !== '' && !isFreeAddress(address);
  if (busy === 'making' || busy === 'opening') {
    const says = busy === 'making' ? 'MSP connects to your storage…' : 'MSP opens your music…';
    return (
      <section className="start-card drop-again" role="status">
        <h2>{says}</h2>
        <progress className="drop-bar" aria-label={says} />
        <p>This takes some seconds. Leave this page open.</p>
      </section>
    );
  }
  return (
    <section className="start-card drop-again">
      {address && <h2>{storage ? 'You are signed in' : 'Sign in to add or change music'}</h2>}
      {address && !storage && <p>MSP does not keep your sign-in, so you do this each time you come back. The music in your storage stays as it is.</p>}
      {own ? <p>Your music goes to <code>{address}</code>, on your own domain.</p> : address ? (
        <>
          <p>Your music goes to <code>{address}</code>. This address is free, for a test with one song. For all your music you need a domain of your own.</p>
          <p><strong>Did you buy a domain?</strong> Type it here, then sign in to Cloudflare{storage && ' again'}. Your song moves there.</p>
        </>
      ) : back ? (
        <p>MSP finds your storage by itself. If Cloudflare asks, choose “Authorize”.</p>
      ) : (
        <>
          <ol className="drop-plain">
            <li>Type your domain below. To test one song for free, leave it empty.</li>
            <li>Choose “Connect Cloudflare”, and sign in there.</li>
            <li>Choose “Authorize”. Cloudflare then brings you back to this page.</li>
          </ol>
          <p className="start-hint">Is R2 not turned on yet, or do you want to buy a domain first? <a href="/start/r2">The guide shows how</a>.</p>
        </>
      )}
      {!own && !back && (
        <TextField name="domain" label="Your domain at Cloudflare" kind="url" optional value={domain} placeholder="yourband.com" onChange={setDomain}
          hint={<>MSP puts your music at <code>music.yourband.com</code>, and changes nothing else on your domain.</>} />
      )}
      {problem && <p className="start-error" role="alert">{problem}</p>}
      {problem === R2_OFF && <p><a className="btn btn-primary" href="/start/r2#r2">Turn on R2</a></p>}
      {client === null && <p className="start-error" role="alert">MSP cannot open the sign-in of Cloudflare now. Load this page again later.</p>}
      {kept === 'no' && <p className="start-error">This browser cannot keep your songs while you are at Cloudflare. Use another browser, or a window that is not private.</p>}
      {!(own && storage) && <button type="button" className={`btn ${address || problem === R2_OFF ? 'btn-secondary' : 'btn-primary'}`} disabled={!client || kept !== 'yes' || busy !== null} onClick={() => (back ? connect('', 'open') : connect(own ? new URL(address).hostname : undefined))}>
        {busy ? 'Opening Cloudflare…' : address || back ? 'Sign in to Cloudflare' : 'Connect Cloudflare'}
      </button>}
      {!address && (back ? <p>First time here? <a href="#place">Set it up</a></p> : <p>Did you add music here before? <a href="#place/back">Sign in to open it</a></p>)}
      <details className="drop-less">
        <summary>What may MSP do in my account?</summary>
        <p>Cloudflare says that MSP may change your storage and your programs. MSP makes only two things, both with the name <code>msp-music</code>: one place for your files, and one small program that shows them to the music apps. Cloudflare calls them a bucket and a Worker. If you type a domain, MSP adds one new address to it. An account with no free address yet gets one, with your artist name in it. A name that is in use stays as it is.</p>
        <p>MSP ends the sign-in when both are made. It keeps no password and no key of your account. Only this page can upload, until you sign out, close this tab, or leave it alone for 30 minutes.</p>
        <p>You can also <a href="https://dash.cloudflare.com/?to=/profile/access-management/authorization" target="_blank" rel="noopener noreferrer">take the permission away at Cloudflare</a>. Your music stays online.</p>
      </details>
    </section>
  );
}
