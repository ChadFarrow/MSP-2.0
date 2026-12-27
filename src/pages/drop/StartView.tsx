import type { ReactNode } from 'react';
import { emptyRelease, type DropRelease } from '../../utils/dropRelease';
import { createStartDraft } from '../../utils/startFeeds';
import { AlbumView } from './AlbumView';
import { FileButton } from './FileButton';

interface StartViewProps {
  busy: boolean;
  message: ReactNode;
  sample: () => void;
}

const SONGS = [['01-first-light', 'First Light', 49], ['02-slow-train-home', 'Slow Train Home', 43], ['03-kitchen-radio', 'Kitchen Radio', 46]] as const;
/** The sample music of public/sample-music/, as the page would hold it. The songs load when somebody plays them. */
const SAMPLE: DropRelease = {
  ...emptyRelease(createStartDraft('en')), artist: 'Nora and the Porch Lamps', title: 'Small Hours',
  // Only for the two buttons in the picture.
  supportUrl: 'https://example.com', lightning: 'nora@example.com',
  cover: { id: 'sample', file: new Blob(), url: '/sample-music/cover.jpg', width: 1500, height: 1500, fromSong: false },
  songs: SONGS.map(([file, title, seconds]) => ({ id: file, title, guessed: false, explicit: false, seconds, file: new File([], `${file}.mp3`), url: `/sample-music/${file}.mp3` }))
};

/** The first screen: what this is, and the way in. */
export function StartView({ busy, message, sample }: StartViewProps) {
  return (
    <>
      <p className="start-lead">StableKraft, Fountain, Podtunes, V4V Music and other open music apps play songs from your own storage, and listeners can support you there directly. This is not Spotify. MSP makes the files that these apps need.</p>
      <p className="drop-row drop-go">
        <a className="btn btn-primary drop-begin" href="#place">Start</a>
        <button type="button" className="start-link" disabled={busy} onClick={sample}>Try it with three sample songs</button>
      </p>
      <p className="start-hint">You need about 30 minutes the first time, and a Cloudflare account with a domain of your own, such as yourband.com, which you pay for each year. MSP shows you how to get both.</p>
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

/** Below both: the way, and the music that was made on another computer. */
export function StartMore({ add }: { add: (files: File[]) => void }) {
  return (
    <>
      <ol className="drop-three">
        <li><h2>Connect your storage</h2><p>Your music lives in your own Cloudflare account. You do this once.</p></li>
        <li><h2>Add your songs</h2><p>MSP reads the titles, the order and the art, so you type very little.</p></li>
        <li><h2>Put it online</h2><p>MSP sends your music to your storage, checks it, and tells the music apps.</p></li>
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
