import { useEffect, useState, type ReactNode } from 'react';
import { OTHER_HOSTS, type OtherHost } from '../data/otherHosts';
import './start.css';

// The 192px logo in public/, never assets/msp-logo.png (1.8 MB, see CLAUDE.md).
const mspLogo = '/msp-logo-192.png';

/** Reading only, from every website: players and MSP itself read the files. Tested on a real bucket, see docs/hosting/cloudflare-r2.md. */
const CORS_POLICY = `[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["range"],
    "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
    "MaxAgeSeconds": 86400
  }
]`;

/** A screenshot of Cloudflare. Without `src` its place says what will be there: put the file in public/guide/r2/ and name it here. */
function Shot({ what, src }: { what: string; src?: string }) {
  return src
    ? <img className="start-shot" src={src} alt={what} loading="lazy" />
    : <p className="start-shot start-shot-empty">Picture to come: {what}</p>;
}

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

function CopyPolicy() {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CORS_POLICY);
      setSaid('Copied.');
    } catch {
      setSaid('Your browser did not copy it. Select the text and copy it yourself.');
    }
  };
  return (
    <>
      <pre className="start-code" role="region" tabIndex={0} aria-label="Text for the CORS policy"><code>{CORS_POLICY}</code></pre>
      <p>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => void copy()}>Copy this text</button>{' '}
        <span role="status">{said}</span>
      </p>
    </>
  );
}

/** Preview branch only: shows how an entry looks while the list is empty. */
const EXAMPLE: OtherHost = {
  name: 'Example: the name of the place', url: '', price: 'What it costs each month or year', card: 'Yes or no', ownName: 'Yes or no',
  folder: 'Yes or no', sentBy: 'The artist who uses it', checked: 'The day of the last check'
};

function HostCard({ host }: { host: OtherHost }) {
  const facts = [
    ['Price', host.price], ['Asks for a payment card', host.card], ['Your own web name', host.ownName],
    ['Upload of a whole folder', host.folder], ['Sent by', host.sentBy], ['Last checked', host.checked]
  ];
  return (
    <li className="start-card">
      <h3>{host.url ? <Outside href={host.url}>{host.name}</Outside> : host.name}</h3>
      <dl className="start-facts">{facts.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>
    </li>
  );
}

/**
 * The short R2 guide for artists, linked from the first page of /start and hidden like it.
 * The long one, with prices, Wrangler and the test record, is docs/hosting/cloudflare-r2.md:
 * a changed step in Cloudflare changes both.
 */
export function R2GuidePage() {
  useEffect(() => { document.title = 'Put your music on Cloudflare R2 - MSP 2.0'; }, []);
  return (
    <div className="start-page">
      <header className="start-header">
        <img src={mspLogo} alt="" width={40} height={40} />
        <span className="start-brand">Guide</span>
        <a href="/add#place">Back to the setup</a>
      </header>
      <main className="start-main start-guide">
        <h1>Put your music on Cloudflare R2</h1>
        <p className="start-lead">R2 is storage on the internet that belongs to you. Your songs, your art and your RSS feed all go there.</p>
        <p>The first 10 GB are free, which is room for about 800 songs as MP3 files, with their art. Use MP3, because every app plays it. FLAC files are two to three times as big, and WAV files are bigger still. Cloudflare can still ask for a card. You also need a web name of your own, such as <code>yourband.com</code>, which you pay for each year.</p>
        <p>Plan about 30 minutes. You do this only once.</p>

        <section>
          <h2>1. Turn on R2</h2>
          <ol>
            <li><Outside href="https://dash.cloudflare.com/sign-up">Make a Cloudflare account</Outside>, or sign in.</li>
            <li>In the menu, choose <strong>Storage &amp; databases</strong>, then <strong>R2</strong>, then <strong>Overview</strong>.</li>
            <li>Follow the steps on the screen to add R2 to your account.</li>
          </ol>
          <Shot what="the Cloudflare menu, with R2 and Overview open" />
        </section>

        <section>
          <h2>2. Get a web name</h2>
          <ol>
            <li>Open <Outside href="https://dash.cloudflare.com/?to=/:account/registrar/register">Register domains</Outside> in Cloudflare.</li>
            <li>Search for a name that you like, and choose <strong>Purchase</strong>.</li>
          </ol>
          <p>Is your name in this Cloudflare account already? Then go to step 3.</p>
          <p className="start-note">Does your name belong to a website somewhere else? Do not move it without help, because a mistake can take the website offline. A second name is simpler.</p>
          <Shot what="the page Register domains, with a search result" />
        </section>

        <section>
          <h2>3. Make a bucket</h2>
          <p>A bucket is the folder that holds all your files. Everyone will be able to open each file in it, so put only files for your releases there.</p>
          <ol>
            <li>Go back to the R2 page, and choose <strong>Create bucket</strong>.</li>
            <li>Type a name with small letters and hyphens, such as <code>my-band-music</code>.</li>
            <li>Leave the other answers as they are, and choose <strong>Create bucket</strong>.</li>
          </ol>
          <Shot what="the page Create bucket, with a name typed in" />
        </section>

        <section>
          <h2>4. Connect your web name</h2>
          <ol>
            <li>Open your bucket, and choose <strong>Settings</strong>.</li>
            <li>Under <strong>Custom Domains</strong>, choose <strong>Add</strong>.</li>
            <li>Type your name with <code>music.</code> in front of it, such as <code>music.yourband.com</code>.</li>
            <li>Choose <strong>Continue</strong>, then <strong>Connect Domain</strong>.</li>
            <li>Wait some minutes, until it says <strong>Active</strong>.</li>
          </ol>
          <Shot what="Custom Domains in the bucket settings, with an active name" />
          <details className="start-details">
            <summary>Do you only want to try it, with no name yet?</summary>
            <p>In the same settings, under <strong>Public Development URL</strong>, choose <strong>Enable</strong>. Type <code>allow</code>, and choose <strong>Allow</strong>. You get a long address that ends with <code>r2.dev</code>.</p>
            <p>Use it for a test only. Cloudflare limits how many people can listen there, and music apps remember the first address that they get.</p>
          </details>
        </section>

        <section>
          <h2>5. Let music players open your files</h2>
          <ol>
            <li>In the same settings, under <strong>CORS Policy</strong>, choose <strong>Add CORS policy</strong>.</li>
            <li>Choose <strong>JSON</strong>, and take out the text that is there.</li>
            <li>Paste this text, and choose <strong>Save</strong>.</li>
          </ol>
          <CopyPolicy />
          <p>With this, players on other websites can read your files. Nobody can change them.</p>
          <Shot what="the CORS policy with this text in it" />
        </section>

        <section>
          <h2>6. Upload your music</h2>
          <ol>
            <li>In MSP, choose <strong>On my website, where I can upload a folder</strong>. Type your web name: <code>https://music.yourband.com</code></li>
            <li>Download your ZIP file, and open it. The folder <code>music</code> is in it.</li>
            <li>In Cloudflare, open your bucket, and choose <strong>Upload</strong>.</li>
            <li>Drag the whole folder <code>music</code> onto the page. Keep every name as it is.</li>
          </ol>
          <p>Your files are then at <code>https://music.yourband.com/music/</code>, each with its own name.</p>
          <Shot what="the bucket with the folder music in it" />
        </section>

        <section>
          <h2>Now go back to MSP</h2>
          <p>Choose <strong>Check my files</strong>. When everything is online, tell the music apps.</p>
          <p>For your next release, MSP makes a new ZIP file. Upload its folder <code>music</code> over the old one.</p>
        </section>
        <section>
          <h2>Other places that work</h2>
          <p>{OTHER_HOSTS.length > 0
            ? 'Other artists use these places, and MSP checked each one with a real song.'
            : 'There is no other place here yet. Later, this list shows places that other artists use and that MSP checked with a real song.'}</p>
          <ul className="start-hosts">{(OTHER_HOSTS.length > 0 ? OTHER_HOSTS : [EXAMPLE]).map(host => <HostCard key={host.name} host={host} />)}</ul>
        </section>
        <div className="start-nav"><a className="btn btn-secondary" href="/add#place">Back to the setup</a></div>
      </main>
    </div>
  );
}
