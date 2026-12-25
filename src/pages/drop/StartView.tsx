import type { ReactNode } from 'react';
import { FileButton } from './FileButton';

interface StartViewProps {
  busy: boolean;
  message: ReactNode;
  add: (files: File[]) => void;
  sample: () => void;
}

/** The first screen: what this is, and the music that was made here before. */
export function StartView({ busy, message, add, sample }: StartViewProps) {
  return (
    <>
      <p className="start-lead">StableKraft, Fountain, V4V Music and other open music apps play songs from your own storage, and listeners can support you there directly. This is not Spotify. MSP makes the files that these apps need.</p>
      <ol className="drop-three">
        <li><strong>Choose where your music lives:</strong> on your website, or in storage that you own. You do this only once.</li>
        <li><strong>Add your songs.</strong> MSP reads the titles, the order and the art, so you type very little.</li>
        <li><strong>Put it online.</strong> MSP checks it, and tells the music apps.</li>
      </ol>
      <p><a className="btn btn-primary drop-begin" href="#place">Start</a></p>
      <p className="start-hint">The first time, plan about 30 minutes for all of this. You need a website where you can upload files, or a domain of your own such as yourband.com, which you pay for each year. MSP does not keep your music, and you need no MSP account.</p>
      <p>Do you want to look around first? <button type="button" className="start-link" disabled={busy} onClick={sample}>Try it with three sample songs</button></p>
      {message}
      <section className="start-card drop-again">
        <h2>Were you here before?</h2>
        <p>Open the ZIP file that MSP gave you. All your music is in it, and you can change it or add to it.</p>
        <div className="drop-row">
          <FileButton label="Open my ZIP file" accept=".zip,application/zip" onFiles={add} />
          <FileButton label="Open the folder" folder accept="" onFiles={add} />
        </div>
        <p className="start-hint">Some computers unpack a ZIP file at once. Then open the folder.</p>
      </section>
    </>
  );
}
