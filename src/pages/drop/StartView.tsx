import type { ReactNode } from 'react';
import { PICTURE_TYPES, SONG_TYPES } from '../../utils/dropFiles';
import { FileButton } from './FileButton';

interface StartViewProps {
  over: boolean;
  busy: boolean;
  message: ReactNode;
  add: (files: File[]) => void;
  sample: () => void;
}

/** The first screen: new songs, or the music that was made here before. */
export function StartView({ over, busy, message, add, sample }: StartViewProps) {
  return (
    <>
      <p className="start-lead">StableKraft, Fountain, V4V Music and other open music apps play songs from your own storage, and listeners can support you there directly. This is not Spotify. MSP makes the files that these apps need.</p>
      <div className={`drop-zone${over ? ' drop-over' : ''}`}>
        <p className="drop-big">Add your songs and your art</p>
        <p>Drag them here, or choose the folder that they are in.</p>
        <div className="drop-row">
          <FileButton label="Choose a folder" primary folder accept="" onFiles={add} />
          <FileButton label="Choose files" multiple accept={`${SONG_TYPES},${PICTURE_TYPES},.zip`} onFiles={add} />
        </div>
        <p className="drop-stay"><strong>Nothing goes online now.</strong> Your songs stay in this browser while you make your release. For a folder, your browser can ask if you want to “upload” the files. You can say yes: MSP only reads them here.</p>
        <p className="start-hint">Use MP3 files, best at 320 kbps: every music and podcast app plays them. 100 MB each at most.</p>
      </div>
      {message}
      <p>No songs here now? <button type="button" className="start-link" disabled={busy} onClick={sample}>Try it with three sample songs</button></p>
      <section className="start-card drop-again">
        <h2>Were you here before?</h2>
        <p>Open the ZIP file that MSP gave you. All your music is in it, and you can change it or add to it.</p>
        <div className="drop-row">
          <FileButton label="Open my ZIP file" accept=".zip,application/zip" onFiles={add} />
          <FileButton label="Open the folder" folder accept="" onFiles={add} />
        </div>
        <p className="start-hint">Some computers unpack a ZIP file at once. Then open the folder.</p>
      </section>
      <ol className="drop-three">
        <li><strong>Add your songs.</strong> MSP reads the titles, the order and the art, so you type very little.</li>
        <li><strong>Put them online</strong> on your website, or in storage that you own. MSP makes the folder.</li>
        <li><strong>Press one button.</strong> MSP tells the music apps.</li>
      </ol>
      <p className="start-hint">The first time, plan about 30 minutes for all of this. You need a website where you can upload files, or a domain of your own such as yourband.com, which you pay for each year. MSP does not keep your music, and you need no MSP account.</p>
    </>
  );
}
