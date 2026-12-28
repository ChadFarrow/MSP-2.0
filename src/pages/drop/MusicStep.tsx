import type { Catalog, Entry } from '../../utils/dropCatalog';
import { PICTURE_TYPES, SONG_TYPES } from '../../utils/dropFiles';
import { isAlbum, isTaken, missingFields, releaseName } from '../../utils/dropRelease';
import { FileButton } from './FileButton';
import { clock, plural } from './words';

interface MusicStepProps {
  entries: Entry[];
  /** What a download now would make, or null while something is missing. */
  now: Catalog | null;
  /** MSP sends the files to the artist's own storage. */
  direct: boolean;
  /** The free address takes one song. */
  oneSong: boolean;
  /** Is all of it in the last ZIP, or in the storage? */
  saved: boolean;
  /** The first page that still needs something. */
  next: string;
  /** Asks to put the changes online. Undefined: there is nothing to put online, or something is in the way. */
  update?: () => void;
  add: (files: File[]) => void;
  takeOut: (guid: string) => void;
  forget: () => void;
}

function state({ base, r }: Entry, now: Catalog | null): { text: string; look: string } {
  const missing = missingFields(r).length;
  if (missing > 0) return { text: missing === 1 ? 'One thing is missing' : `${missing} things are missing`, look: 'wrong' };
  if (!isTaken(base)) return { text: 'New', look: 'new' };
  const told = now?.releases.find(draft => draft.releaseFeedGuid === base.releaseFeedGuid)?.told.release ?? base.told.release;
  if (told !== 'no') return { text: 'The apps know it', look: 'ok' };
  return { text: base.told.release !== 'no' ? 'Changed' : 'The apps do not know it yet', look: 'new' };
}

/** Everything of the artist: open a release, add one, take one out. */
export function MusicStep({ entries, now, direct, oneSong, saved, next, update, add, takeOut, forget }: MusicStepProps) {
  const artist = entries[0].r;
  const face = artist.photo ?? artist.cover;
  return (
    <>
      <p>{direct ? (saved ? 'All of this is in your storage.' : 'This browser holds your changes. They are not in your storage yet.') : saved ? 'All of this is in your last ZIP file.' : 'This browser holds your changes. They are not in a ZIP file yet.'}</p>
      <ul className="drop-releases drop-releases-artist">
        <li>
          <a href="#artist" tabIndex={-1} aria-hidden="true">{face ? <img className="drop-thumb" src={face.url} alt="" /> : <span className="drop-thumb drop-no-cover">No photo</span>}</a>
          <div className="drop-release-words">
            <h2><a href="#artist">{artist.artist.trim() || 'No name yet'}</a></h2>
            <p>Your artist page</p>
          </div>
          <div className="drop-row"><a className="btn btn-secondary" href="#artist" aria-label="View: your artist page">View</a></div>
        </li>
      </ul>
      <ul className="drop-releases">
        {entries.map(entry => {
          const { r, base } = entry;
          const name = releaseName(r) || 'No title yet';
          const { text, look } = state(entry, now);
          return (
            <li key={base.releaseFeedGuid}>
              <a href={`#songs/${base.releaseFeedGuid}`} tabIndex={-1} aria-hidden="true">{r.cover ? <img className="drop-thumb" src={r.cover.url} alt="" /> : <span className="drop-thumb drop-no-cover">No art</span>}</a>
              <div className="drop-release-words">
                <h2><a href={`#songs/${base.releaseFeedGuid}`}>{name}</a></h2>
                <p>{isAlbum(r) ? `Album, ${plural(r.songs.length, 'song')}` : 'Song'}, {clock(r.songs.reduce((sum, song) => sum + song.seconds, 0))}</p>
                <p className={`drop-state drop-state-${look}`}>{text}</p>
              </div>
              <div className="drop-row">
                <a className="btn btn-secondary" href={`#songs/${base.releaseFeedGuid}`} aria-label={`View: ${name}`}>View</a>
                <button type="button" className="btn btn-secondary" onClick={() => takeOut(base.releaseFeedGuid)} aria-label={`Take out: ${name}`}>Take out</button>
              </div>
            </li>
          );
        })}
      </ul>
      <section className="start-card drop-again">
        <h2>Add a release</h2>
        {oneSong ? <p>Your free address is for a test with one song. For more music you need a domain of your own. Did you buy one? <a href="#place">Connect it here</a>.</p> : (
          <>
            <p>Choose the songs and the art of one song or one album. You can also drag them here.</p>
            <div className="drop-row">
              <FileButton label="Choose a folder" folder accept="" onFiles={add} />
              <FileButton label="Choose files" multiple accept={`${SONG_TYPES},${PICTURE_TYPES}`} onFiles={add} />
            </div>
          </>
        )}
      </section>
      <div className="start-nav">
        {update ? <button type="button" className="btn btn-primary" onClick={update}>Put my changes online</button> : <a className="btn btn-primary" href={next}>{now ? saved ? now.told !== 'no' && now.releases.every(draft => draft.told.release !== 'no') ? 'See your links' : 'See if it is online' : 'Save and put it online' : 'See what is missing'}</a>}
      </div>
      <p className="start-hint drop-forget">Not your computer? <button type="button" className="start-link" onClick={forget}>Take my music out of this browser</button></p>
    </>
  );
}
