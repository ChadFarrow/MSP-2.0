import { useEffect, type ReactNode } from 'react';
import './start.css';
import './drop/drop.css';

// The 192px logo in public/, never assets/msp-logo.png (1.8 MB, see CLAUDE.md).
const mspLogo = '/msp-logo-192.png';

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

/**
 * The way for an artist who has no Cloudflare yet: "Set it up" on /add comes here, and the last step goes back there.
 * Only Cloudflare for now (Chad, 2026-12-27). The steps by hand and the list of other places were here until 9f1795f.
 * The long one, with prices, Wrangler and the test record, is docs/hosting/cloudflare-r2.md:
 * a changed step in Cloudflare changes both.
 */
export function R2GuidePage() {
  useEffect(() => { document.title = 'Set up Cloudflare - MSP 2.0'; }, []);
  // The browser looks for the step in the address before React made it.
  useEffect(() => { document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, []);
  return (
    <div className="start-page">
      <main className="start-main start-guide">
        <header className="drop-brand">
          <img src={mspLogo} alt="" width={44} height={44} />
          <span>Music Side Project</span>
          <a href="/add#place">Back to “Add your songs”</a>
        </header>
        <h1>Set up Cloudflare for your music</h1>
        <p className="start-lead">Your Cloudflare account does two jobs. It holds your music, in storage that belongs to you, with the name R2. And it is how you sign in to MSP.</p>
        <p>The first 10 GB are free, which is room for about 800 songs as MP3 files, with their art. Use MP3, because every app plays it.</p>
        <p>You do this setup only once. After that, you sign in with the same Cloudflare account each time you add or change your music in MSP.</p>
        <p>Do you have a website already? Keep it as it is. Your songs live next to it.</p>

        <section>
          <h2>What you need</h2>
          <ul>
            <li>About 15 minutes.</li>
            <li>A card or PayPal. The storage is free, but Cloudflare asks for a way to pay.</li>
            <li>No domain, if you only want to test. With Cloudflare you can put one song online for free, and see how everything works.</li>
            <li>For more than one song: a domain of your own, often for $10 to $15 a year. You buy it at Cloudflare, in step 2 or later.</li>
          </ul>
        </section>

        <section>
          <h2 id="r2">1. Turn on R2</h2>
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
          <h2>2. One song, or all your music?</h2>
          <div className="start-cards">
            <div className="start-card">
              <h3>One song, for free</h3>
              <p>If you only want to try it first, you can skip the domain for now. MSP gives you a free address for one song, and the music apps get that song. You can <a href="#later">buy a domain later</a>.</p>
              <p><a className="start-address" href="#connect">Go to step 3</a></p>
            </div>
            <div className="start-card">
              <h3>All your music, with a domain</h3>
              <p>With a domain of your own, you can add as many songs as fit, and their address is yours.</p>
              <p><a className="start-address" href="#domain">Buy a domain</a></p>
            </div>
          </div>
          <h2 id="domain">Buy a domain</h2>
          <p>A domain is a name such as <code>yourband.com</code>. Your songs need one of your own, because the music apps remember the address of each song. With your own domain that address stays the same, as long as you keep the domain.</p>
          <p>Listeners almost never see it, so a cheap one is fine. If you have no website yet, take the name of your band: you can use it for a website later too. One domain is enough for all your releases.</p>
          <p>Do you have a domain at another company? Leave it there, and buy a second one here. MSP can only connect a domain that is in your Cloudflare account.</p>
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
        </section>

        <section>
          <h2 id="connect">3. Connect it in MSP</h2>
          <p>That is all you do at Cloudflare. In MSP you sign in with the same Cloudflare account. If you bought a domain, you type it there. MSP then makes the place for your files, and connects your domain to it.</p>
          <p><a className="btn btn-primary start-go" href="/add#place/ready">Connect it</a></p>
          <p>With a domain, your music lives at <code>music.yourband.com</code>. The name <code>yourband.com</code> itself stays free, for a website now or later.</p>
        </section>

        <section>
          <h2 id="later">Did you start without a domain?</h2>
          <p>Then your test song has a free address. When you want to add all your music, give your storage a domain:</p>
          <ol>
            <li><a href="#domain">Buy a domain</a>, as above. Use the same Cloudflare account.</li>
            <li>Open <a href="/add#place/ready">the sign-in</a> in MSP, on any computer. Type your domain, and sign in to Cloudflare. MSP opens your song.</li>
            <li>Put your music online again. Your song is in your storage already, so this is quick. MSP then tells the music apps that your song moved.</li>
          </ol>
          <p>From then on, your free address leads to your domain, so the apps find your song there. Now you can add all your songs.</p>
        </section>

        <div className="start-nav"><a className="btn btn-secondary" href="/add#place">Back</a></div>
      </main>
    </div>
  );
}
