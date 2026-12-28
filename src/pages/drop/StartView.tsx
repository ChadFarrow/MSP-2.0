import { Fragment, type ReactNode } from 'react';
import { emptyRelease, type DropRelease } from '../../utils/dropRelease';
import { createStartDraft } from '../../utils/startFeeds';
import { AlbumView } from './AlbumView';
import { FileButton } from './FileButton';

const SONGS = [['01-first-light', 'First Light', 49], ['02-slow-train-home', 'Slow Train Home', 43], ['03-kitchen-radio', 'Kitchen Radio', 46]] as const;
/** The sample music of public/sample-music/, as the page would hold it. The songs load when somebody plays them. */
const SAMPLE: DropRelease = {
  ...emptyRelease(createStartDraft('en')), artist: 'Nora and the Porch Lamps', title: 'Small Hours',
  // Only for the two buttons in the picture.
  supportUrl: 'https://example.com', lightning: 'nora@example.com',
  cover: { id: 'sample', file: new Blob(), url: '/sample-music/cover.jpg', width: 1500, height: 1500, fromSong: false },
  songs: SONGS.map(([file, title, seconds]) => ({ id: file, title, guessed: false, explicit: false, seconds, file: new File([], `${file}.mp3`), url: `/sample-music/${file}.mp3` }))
};

/** Chad's own list, by hand: apps that do music well and read the Podcast Index. Only he adds or removes one. Alphabetical. */
const APPS = [
  ['Boost Me Bitch', 'https://www.boostmebitch.com'], ['Fountain', 'https://fountain.fm'], ['OnlyBoosts', 'https://onlyboosts.social'],
  ['Podtunes', 'https://podtunes.app'], ['StableKraft', 'https://stablekraft.app'], ['V4V Music', 'https://v4vmusic.com']
] as const;

/** The first screen: what this is, and the way in. */
export function StartView({ message }: { message: ReactNode }) {
  return (
    <>
      <p className="start-lead">
        Apps such as {APPS.map(([name, url], i) => (
          <Fragment key={name}>
            {i > 0 && (i === APPS.length - 1 ? ' and ' : ', ')}
            <a href={url} target="_blank" rel="noopener noreferrer">{name}</a>
          </Fragment>
        ))} play songs from your own storage. Listeners can support you there directly.
      </p>
      <p><a className="btn btn-primary drop-begin" href="#place">Start</a></p>
      {message}
    </>
  );
}

/** Beside it: what the artist gets. It plays. */
export const StartAlbum = () => (
  <aside aria-label="Example">
    <AlbumView r={SAMPLE} />
    <p className="drop-example">An example of an album in a music app</p>
  </aside>
);

/** Below both: what it takes (Cloudflare either way, then one song or a domain: Chad, 2026-12-27), the way, and the music that was made on another computer. */
export function StartMore({ add }: { add: (files: File[]) => void }) {
  return (
    <>
      <section className="drop-ways">
        <div>
          <h2>You need a Cloudflare account</h2>
          <p>It does two jobs. It holds your music, in storage that is yours. And it is how you sign in here: MSP has no account and no password for you.</p>
          <p>The account is free. Cloudflare asks for a card or PayPal, but you pay only when you use more than 10 GB.</p>
        </div>
        <div className="start-card">
          <h2>One song, for free</h2>
          <p>Test it all with one song, on a free address. You hear it play, and the music apps get it too.</p>
          <p>You can add a domain later. Your song then moves there.</p>
        </div>
        <div className="start-card">
          <h2>All your music, with a domain</h2>
          <p>Buy a domain such as yourband.com at Cloudflare, often for $10 to $15 a year. The address of your music is then your own.</p>
          <p>The 10 GB have room for about 800 songs.</p>
        </div>
      </section>
      <ol className="drop-three">
        <li><h2>Set up Cloudflare</h2><p>MSP shows you each step, with pictures. It takes about 15 minutes, and you do it once.</p></li>
        <li><h2>Add your songs</h2><p>MSP reads the titles, the order and the art, so you type very little.</p></li>
        <li><h2>Put it online</h2><p>MSP sends your music to your storage and checks it. The music apps then find it through the Podcast Index.</p></li>
      </ol>
      <section className="drop-before">
        <div>
          <h2>Did you add music here before?</h2>
          <p>In the same browser, MSP opens it by itself. On another computer, open the ZIP copy that you kept, before you add more.</p>
        </div>
        <div className="drop-row">
          <FileButton label="Open my ZIP file" accept=".zip,application/zip" onFiles={add} />
          <FileButton label="Open the folder" folder accept="" onFiles={add} />
        </div>
      </section>
    </>
  );
}
