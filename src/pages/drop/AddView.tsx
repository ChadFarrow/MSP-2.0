import type { ReactNode } from 'react';
import { PICTURE_TYPES, SONG_TYPES } from '../../utils/dropFiles';
import { FileButton } from './FileButton';

interface AddViewProps {
  over: boolean;
  /** The free address takes one song. */
  oneSong: boolean;
  /** Where the music will live. */
  site: string;
  message: ReactNode;
  add: (files: File[]) => void;
}

/** The first songs, once MSP knows where they will live. */
export function AddView({ over, oneSong, site, message, add }: AddViewProps) {
  const folder = <FileButton label="Choose a folder" primary={!oneSong} folder accept="" onFiles={add} />;
  return (
    <>
      <p>Your music will live at <code>{site}</code>. <a href="#place">Change it</a></p>
      {oneSong && (
        <p className="start-note"><strong>This free address is for a test with one song.</strong> Choose one song and its art. For all your music you need a domain of your own. <a href="#place">Connect your domain</a></p>
      )}
      <div className={`drop-zone${over ? ' drop-over' : ''}`}>
        <p className="drop-big">{oneSong ? 'Add one song and its art' : 'Add your songs and your art'}</p>
        <p>Drag {oneSong ? 'the files' : 'them'} here, or choose {oneSong ? 'them. In a folder with more songs, you choose one.' : 'the folder that they are in.'}</p>
        <div className="drop-row">
          {!oneSong && folder}
          <FileButton label="Choose files" primary={oneSong} multiple accept={`${SONG_TYPES},${PICTURE_TYPES},.zip`} onFiles={add} />
          {oneSong && folder}
        </div>
        <p className="drop-stay"><strong>Nothing goes online now.</strong> Your songs stay in this browser while you make your release. For a folder, your browser can ask if you want to “upload” the files. You can say yes: MSP only reads them here.</p>
        <p className="start-hint">Did you add music here before, and is it gone from this browser? Choose your ZIP file: MSP opens everything again.</p>
        <p className="start-hint">Use MP3 files, best at 320 kbps: every music and podcast app plays them. 100 MB each at most.</p>
      </div>
      {message}
    </>
  );
}
