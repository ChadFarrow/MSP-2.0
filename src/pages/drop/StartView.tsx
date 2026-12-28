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

/** Below both: the way, and the music that was made on another computer. One song or a domain is a choice for later: not on this page (Chad, 2026-12-28). */
export function StartMore({ add }: { add: (files: File[]) => void }) {
  return (
    <>
      <ol className="drop-three">
        <li><h2>Set up Cloudflare</h2><p><strong>You need a Cloudflare account.</strong> It is free, and it holds your music.</p></li>
        <li><h2>Add your songs</h2><p>MSP fills in the titles, the order and the art from your files.</p></li>
        <li><h2>Put it online</h2><p>MSP sends your music to your storage. The music apps then find it through the Podcast Index.</p></li>
      </ol>
      <section className="drop-before">
        <div>
          <h2>Did you add music here before?</h2>
          <p>In the same browser, MSP opens it by itself. On another computer, open your ZIP copy first.</p>
        </div>
        <div className="drop-row">
          <FileButton label="Open my ZIP file" accept=".zip,application/zip" onFiles={add} />
          <FileButton label="Open the folder" folder accept="" onFiles={add} />
        </div>
      </section>
    </>
  );
}
