import { useEffect, useState } from 'react';
import type { Catalog, Entry } from '../../utils/dropCatalog';
import { canPickFolder, PICTURE_TYPES, SONG_TYPES } from '../../utils/dropFiles';
import { isAlbum, isTaken, missingFields, releaseName } from '../../utils/dropRelease';
import { isInApps } from '../../utils/inApps';
import { FileButton } from './FileButton';
import { clock, plural } from './words';

interface MusicStepProps {
  entries: Entry[];
  /** What an upload now would put online, or null while something is missing. */
  now: Catalog | null;
  /** The free address takes one song. */
  oneSong: boolean;
  /** Is all of it in the storage? */
  saved: boolean;
  /** The first page that still needs something. */
  next: string;
  /** Asks to put the changes online. Undefined: there is nothing to put online, or something is in the way. */
  update?: () => void;
  add: (files: File[]) => void;
  takeOut: (guid: string) => void;
  /** Undefined while the artist is signed in: “Sign out” does it then. */
  forget?: () => void;
}

/** `there`: does the index have it? Without an answer the page says nothing. */
function state({ base, r }: Entry, now: Catalog | null, there: boolean | null | undefined): { text: string; look: string } {
  const missing = missingFields(r).length;
  if (missing > 0) return { text: missing === 1 ? 'One thing is missing' : `${missing} things are missing`, look: 'wrong' };
  if (!isTaken(base)) return { text: 'New', look: 'new' };
  const told = now?.releases.find(draft => draft.releaseFeedGuid === base.releaseFeedGuid)?.told.release ?? base.told.release;
  if (told !== 'no') return { text: 'The apps know it', look: 'ok' };
  if (base.told.release !== 'no') return { text: 'Changed', look: 'new' };
  return there ? { text: 'The apps know it', look: 'ok' } : { text: there === false ? 'The apps do not know it yet' : '', look: 'new' };
}

/** Everything of the artist: open a release, add one, take one out. */
export function MusicStep({ entries, now, oneSong, saved, next, update, add, takeOut, forget }: MusicStepProps) {
  const artist = entries[0].r;
  // A list from another device can be older than what the apps know.
  const [there, setThere] = useState<Partial<Record<string, boolean | null>>>({});
  const doubt = entries.filter(({ base }) => isTaken(base) && base.told.release === 'no').map(({ base }) => base.releaseFeedGuid).join(' ');
  useEffect(() => {
    let current = true;
    for (const guid of doubt.split(' ').filter(Boolean)) void isInApps(guid).then(found => { if (current) setThere(before => ({ ...before, [guid]: found })); });
    return () => { current = false; };
  }, [doubt]);
  const face = artist.photo ?? artist.cover;
  return (
    <>
      <p>{saved ? 'All of this is in your storage.' : 'This browser holds your changes. They are not in your storage yet.'}</p>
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
          const { text, look } = state(entry, now, there[base.releaseFeedGuid]);
          return (
            <li key={base.releaseFeedGuid}>
              <a href={`#songs/${base.releaseFeedGuid}`} tabIndex={-1} aria-hidden="true">{r.cover ? <img className="drop-thumb" src={r.cover.url} alt="" /> : <span className="drop-thumb drop-no-cover">No art</span>}</a>
              <div className="drop-release-words">
                <h2><a href={`#songs/${base.releaseFeedGuid}`}>{name}</a></h2>
                <p>{isAlbum(r) ? `Album, ${plural(r.songs.length, 'song')}` : 'Song'}, {clock(r.songs.reduce((sum, song) => sum + song.seconds, 0))}</p>
                {text && <p className={`drop-state drop-state-${look}`}>{text}</p>}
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
            <p>Choose the songs and the art of one song or one album.<span className="drop-mouse"> You can also drag them here.</span></p>
            <div className="drop-row">
              {canPickFolder() && <FileButton label="Choose a folder" folder accept="" onFiles={add} />}
              <FileButton label="Choose files" multiple accept={`${SONG_TYPES},${PICTURE_TYPES}`} onFiles={add} />
            </div>
          </>
        )}
      </section>
      <div className="start-nav">
        {update ? <button type="button" className="btn btn-primary" onClick={update}>Put my changes online</button> : <a className="btn btn-primary" href={next}>{now ? saved ? now.told !== 'no' && now.releases.every(draft => draft.told.release !== 'no') ? 'See your links' : 'See if it is online' : 'Save and put it online' : 'See what is missing'}</a>}
      </div>
      {forget && <p className="start-hint drop-forget">Not your computer? <button type="button" className="start-link" onClick={forget}>Take my music out of this browser</button></p>}
    </>
  );
}
