import { useEffect, useState, type ReactNode } from 'react';
import { OTHER_HOSTS, type OtherHost } from '../data/otherHosts';
import { SiteCheckCard } from './drop/SiteCheckCard';
import './start.css';
import './drop/drop.css';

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

/** A screenshot of Cloudflare from public/guide/r2/. All have one size and one zoom; the numbers in them are those of `what`. A press shows it bigger. */
function Shot({ name, what }: { name: string; what: string }) {
  const src = `/guide/r2/${name}.webp`;
  return (
    <figure className="start-figure">
      <a href={src} target="_blank" rel="noopener noreferrer"><img className="start-shot" src={src} alt={what} width={1000} height={625} loading="lazy" /></a>
      <figcaption>{what}</figcaption>
    </figure>
  );
}

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

/** The field opens under the question, so that nobody has to leave the guide. */
function WebsiteCheck() {
  const [open, setOpen] = useState(false);
  const show = () => {
    setOpen(!open);
    // After the render.
    window.requestAnimationFrame(() => document.getElementById('start-look')?.focus());
  };
  return (
    <>
      <p>Not sure? <button type="button" className="start-link" aria-expanded={open} onClick={show}>MSP can check your website for you</button></p>
      {open && <SiteCheckCard guide />}
    </>
  );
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
    ['Price', host.price], ['Asks for a payment card', host.card], ['Your own domain', host.ownName],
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
        <p>The first 10 GB are free, which is room for about 800 songs as MP3 files, with their art. Use MP3, because every app plays it.</p>
        <p>You do this setup only once. After that, you sign in with the same Cloudflare account each time you add or change your music in MSP.</p>

        <section>
          <h2>Do you need this?</h2>
          <p><strong>Yes, if you have no website,</strong> or if your website is on Wix, Squarespace or something similar. Those websites give you no place to upload a folder of songs. Keep your website as it is: your songs live here, next to it.</p>
          <p><strong>Yes, if your website is on Bandzoogle.</strong> You can upload songs there, but we do not recommend it for the music apps. Its song links are temporary, so a song can stop playing.</p>
          <p><strong>No, if you can upload files to your own website.</strong> Then your songs can live there, and you can skip this guide.</p>
          <WebsiteCheck />
        </section>

        <section>
          <h2>What you need</h2>
          <ul>
            <li>About 30 minutes, the first time.</li>
            <li>A card or PayPal. The storage is free, but Cloudflare asks for a way to pay.</li>
            <li>A domain of your own. You buy it in step 2, often for $10 to $15 a year.</li>
          </ul>
        </section>

        <section>
          <h2>1. Turn on R2</h2>
          <ol>
            <li><Outside href="https://dash.cloudflare.com/sign-up">Make a Cloudflare account</Outside>, or sign in. For a new account, Cloudflare sends you an email. Open it, and confirm your address.</li>
            <li>Open <Outside href="https://dash.cloudflare.com/?to=/:account/r2/overview">R2 Object Storage</Outside>. In the menu on the left it is below <strong>Storage &amp; databases</strong>.</li>
          </ol>
          <Shot name="menu-r2" what="The menu on the left: 1. Storage & databases, 2. R2 Object Storage." />
          <ol start={3}>
            <li>Choose <strong>Activate R2</strong>.</li>
          </ol>
          <Shot name="activate-r2" what="The button Activate R2 is below the list of prices." />
          <ol start={4}>
            <li>Cloudflare asks how you want to pay, for example with a card or PayPal. The price today is $0. You pay only when you use more than the free part, which shouldn't happen.</li>
            <li>Fill in your address, check the two boxes, and choose <strong>Activate R2</strong>.</li>
          </ol>
          <Shot name="pay-0" what="1. Choose one way to pay. 2. The price today is $0." />
        </section>

        <section>
          <h2 id="domain">2. Buy a domain</h2>
          <p>A domain is a name such as <code>yourband.com</code>. Your songs need one of your own, because the music apps remember the address of each song. With your own domain that address stays the same, as long as you keep the domain.</p>
          <p>Listeners almost never see it, so a cheap one is fine. If you have no website yet, take the name of your band: you can use it for a website later too. One domain is enough for all your releases.</p>
          <ol>
            <li>Open <Outside href="https://dash.cloudflare.com/?to=/:account/registrar/register">Register domains</Outside>. In the menu on the left it is below <strong>Domains</strong>, then <strong>Registrations</strong>.</li>
            <li>Type a name, and choose <strong>Search</strong>. Use only the letters a to z, numbers and hyphens: Cloudflare does not sell names with letters such as é or ü.</li>
          </ol>
          <Shot name="find-domain" what="1. Type a name. 2. Choose Search." />
          <ol start={3}>
            <li>Look at the small text <strong>Renews at</strong>. That is the price for each year after the first one.</li>
            <li>Choose a name, and buy it. Cloudflare asks for your name, address and phone number. Every domain needs a real owner, so fill in what is true.</li>
            <li>Leave the automatic renewal on. Without the domain your songs stop.</li>
          </ol>
          <Shot name="domain-price" what="The small text below the price shows what you pay each year after the first one." />
          <p className="start-note"><strong>Confirm your email address.</strong> If Cloudflare sends you an email about your new domain, open it and choose the link in it. Look in your spam folder too. If you do not confirm the address, Cloudflare must turn your domain off, and your songs stop until you do.</p>
          <p>If you only want to try it first with one song, you can skip the domain for now. MSP then gives you a free address for a test. You can <a href="#later">buy a domain later</a>, when you know that you want to go on.</p>
        </section>

        <section>
          <h2>3. Connect it in MSP</h2>
          <p>That is all you do at Cloudflare. MSP does the rest: it makes the place for your files, and connects your domain to it.</p>
          <ol>
            <li>Go to <a href="/add#place">Add your songs</a>, and choose <strong>In my own storage at Cloudflare</strong>.</li>
            <li>Type your domain, such as <code>yourband.com</code>.</li>
            <li>Choose <strong>Connect Cloudflare</strong>. Sign in with the account in which you bought the domain, and choose <strong>Authorize</strong>.</li>
            <li>Cloudflare brings you back to MSP. Add your songs, and MSP sends them to your storage. The first time, Cloudflare needs some minutes to make your address.</li>
          </ol>
          <p>Your music lives at <code>music.yourband.com</code>. The name <code>yourband.com</code> itself stays free, for a website now or later.</p>
        </section>

        <section>
          <h2 id="later">Did you start without a domain?</h2>
          <p>Then your test song has a free address. When you want to add all your music, give your storage a domain:</p>
          <ol>
            <li><a href="#domain">Buy a domain</a>, as in step 2. Use the same Cloudflare account.</li>
            <li>In MSP, open <a href="/add#place">Where will your music live?</a></li>
            <li>Type your domain, and choose <strong>Connect again</strong>.</li>
            <li>Choose <strong>Send my music</strong>. Your song is there already, so this is quick.</li>
          </ol>
          <p>The music apps do not know the free address, so nothing breaks. Now you can add all your songs, and tell the apps.</p>
        </section>

        <details className="start-details">
        <summary>Do it all by hand, without “Connect Cloudflare”</summary>
        <p>Use this only if the connection from MSP does not work for you. First do steps 1 and 2 above.</p>
        <section>
          <h2>Make a bucket</h2>
          <p>A bucket is the place in R2 that holds all your files. Everyone will be able to open each file in it, so put only files for your releases there.</p>
          <ol>
            <li>Go back to <Outside href="https://dash.cloudflare.com/?to=/:account/r2/overview">R2 Object Storage</Outside>, and choose <strong>Create bucket</strong>.</li>
            <li>Type a name with small letters and hyphens, such as <code>my-band-music</code>.</li>
            <li>Leave the other answers as they are, and choose <strong>Create bucket</strong>.</li>
          </ol>
          <Shot name="make-bucket" what="1. Type a name for the bucket. 2. Choose Create bucket." />
        </section>

        <section>
          <h2>Connect your domain by hand</h2>
          <ol>
            <li>In your bucket, choose <strong>Settings</strong>.</li>
            <li>Next to <strong>Custom Domains</strong>, choose <strong>Add</strong>.</li>
            <li>Type your domain with <code>music.</code> in front of it, such as <code>music.yourband.com</code>.</li>
            <li>Choose <strong>Continue</strong>, then <strong>Connect Domain</strong>.</li>
            <li>Wait some minutes, until it says <strong>Active</strong>.</li>
          </ol>
          <Shot name="bucket-settings" what="1. Settings. 2. Add your domain. 3. Add the CORS policy, which is the next part." />
          <p>Does Cloudflare show you a help page here? Then this account has no domain yet. Go back to step 2.</p>
          <details className="start-details">
            <summary>Do you only want to try it, with no domain yet?</summary>
            <p>In the same settings, next to <strong>Public Development URL</strong>, choose <strong>Enable</strong>. Type <code>allow</code>, and choose <strong>Allow</strong>. You get a long address that ends with <code>r2.dev</code>.</p>
            <p>Use it for a test with one song only. Cloudflare limits how many people can listen there, and music apps remember the first address that they get.</p>
          </details>
        </section>

        <section>
          <h2>Let music players open your files</h2>
          <ol>
            <li>In the same settings, next to <strong>CORS Policy</strong>, choose <strong>Add</strong>.</li>
            <li>Take out the text that is there.</li>
            <li>Paste this text, and choose <strong>Save</strong>.</li>
          </ol>
          <CopyPolicy />
          <Shot name="cors-policy" what="1. The text goes here. 2. Choose Save." />
          <p>With this, players on other websites can read your files. Nobody can change them.</p>
        </section>

        <section>
          <h2>Upload your music by hand</h2>
          <ol>
            <li>In MSP, choose <strong>On my website, where I can upload a folder</strong>. Type your domain: <code>https://music.yourband.com</code></li>
            <li>Download your ZIP file, and open it. The folder <code>music</code> is in it.</li>
            <li>In Cloudflare, open your bucket, and choose <strong>Upload</strong>.</li>
            <li>Drag the whole folder <code>music</code> onto the page. Keep every name as it is.</li>
          </ol>
          <p>Your files are then at <code>https://music.yourband.com/music/</code>, each with its own name.</p>
        </section>

        <section>
          <h2>Go back to MSP</h2>
          <p>Choose <strong>Check my files</strong>. When everything is online, tell the music apps.</p>
          <p>For your next release, MSP makes a new ZIP file. Upload its folder <code>music</code> over the old one.</p>
        </section>
        </details>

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
