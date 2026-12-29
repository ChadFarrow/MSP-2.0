import { LANGUAGES } from '../../types/feed';
import { PICTURE_TYPES, SONG_TYPES } from '../../utils/dropFiles';
import { hasOwnSupport, isAlbum, ownSupport, releaseName, releaseNoun, supportOf, type DropRelease, type DropSong } from '../../utils/dropRelease';
import { RequiredHint, RequiredMark, TextField } from '../start/fields';
import { FileButton } from './FileButton';
import { PictureNote } from './PictureNote';
import { PlayButton } from './PlayButton';
import { SupportFields } from './SupportFields';
import { usePlayer } from './usePlayer';
import { clock, plural } from './words';

export interface DropStepProps {
  r: DropRelease;
  set: (change: Partial<DropRelease>) => void;
}

function SongList({ r, set, errors }: DropStepProps & { errors: Record<string, string> }) {
  // From the artist's computer.
  const player = usePlayer(r.songs);
  const change = (id: string, part: Partial<DropSong>) => set({ songs: r.songs.map(song => (song.id === id ? { ...song, ...part } : song)) });
  const move = (i: number, by: number) => {
    const songs = [...r.songs];
    [songs[i], songs[i + by]] = [songs[i + by], songs[i]];
    set({ songs });
  };
  const { current } = player;
  return (
    <>
      <ol className="drop-list">
        {r.songs.map((song, i) => {
          const id = `song-${song.id}`;
          const about = song.title || `song ${i + 1}`;
          return (
            <li key={song.id}>
              <span className="drop-no">{i + 1}</span>
              <PlayButton song={song} no={i + 1} player={player} />
              <div className="drop-list-main">
                {/* A text area, so that a long title gets more lines on a phone. It is still one line of text: Enter goes on, as in a field. */}
                <div className="drop-title" data-text={song.title}>
                  <textarea id={`start-${id}`} className="form-input" rows={1} aria-label={`Title of song ${i + 1}`} aria-required aria-invalid={!!errors[id]} aria-describedby={errors[id] && `start-${id}-error`}
                    value={song.title} onChange={e => change(song.id, { title: e.target.value.replace(/\s*[\r\n]+\s*/g, ' '), guessed: false })}
                    onKeyDown={e => {
                      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }} />
                </div>
                {errors[id] && <p id={`start-${id}-error`} className="start-error">{errors[id]}</p>}
                {song.guessed && (
                  <p className="drop-guess">Is this title right? MSP took it from the file name.{' '}
                    <button type="button" className="start-link" onClick={() => change(song.id, { guessed: false })} aria-label={`Yes, it is right: ${about}`}>Yes, it is right</button>
                  </p>
                )}
              </div>
              <span className="drop-time">{clock(song.seconds)}</span>
              <span className="drop-tools">
                <button type="button" className="drop-tool" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move up: ${about}`}>↑</button>
                <button type="button" className="drop-tool" disabled={i === r.songs.length - 1} onClick={() => move(i, 1)} aria-label={`Move down: ${about}`}>↓</button>
                <button type="button" className="drop-tool" onClick={() => set({ songs: r.songs.filter(one => one.id !== song.id) })} aria-label={`Take out: ${about}`}>✕</button>
              </span>
            </li>
          );
        })}
      </ol>
      {current && <audio key={current.id} {...player.audio} />}
    </>
  );
}

/** Filled in from the artist page, and the artist can change it for this release (Chad, 2026-12-28). `first`: nothing is online yet, and the artist page comes next. */
function Support({ r, set, errors, first }: DropStepProps & { errors: Record<string, string>; first: boolean }) {
  const noun = releaseNoun(r);
  const own = hasOwnSupport(r);
  const filled = !!(r.supportUrl.trim() || r.lightning.trim());
  return (
    <section className="drop-support-own">
      <h2>How listeners support you</h2>
      <p className="start-hint">{filled && own ? `What you changed here is only for this ${noun}. Your artist page stays as it is.`
        : filled ? `This comes from your artist page. If you change it here, it changes only for this ${noun}.`
        : first ? 'Your artist page gets this too, and so does the music that you add later.'
          : <>What you type here is only for this {noun}. For all your music, add it <a href="#artist">on your artist page</a>.</>}</p>
      <SupportFields {...supportOf(r)} set={change => set(ownSupport(r, change))} errors={errors} />
      {filled && own && <button type="button" className="btn btn-secondary" onClick={() => set({ ownSupportUrl: undefined, ownLightning: undefined })}>Use what is on my artist page</button>}
    </section>
  );
}

interface SongsStepProps extends DropStepProps {
  /** By the id of the field. Empty until the artist tries to go on. */
  errors: Record<string, string>;
  /** The free address takes one song. */
  oneSong: boolean;
  /** It was put online before, so nobody has to check what MSP read from the files. */
  known: boolean;
  /** Nothing of the artist is online yet. */
  first: boolean;
  add: (files: File[]) => void;
}

/** Page 1: what MSP read from the files, to correct. */
export function SongsStep({ r, set, errors, oneSong, known, first, add }: SongsStepProps) {
  const noun = releaseNoun(r);
  return (
    <>
      <p>{known ? 'You can change everything here. Nothing goes online before you say yes.' : 'MSP filled this in from your files. Correct what is wrong.'}</p>
      <RequiredHint />
      {isAlbum(r) && <TextField name="title" label="Album title" value={r.title} error={errors.title} onChange={title => set({ title })} />}
      <div className="start-field">
        <span className="start-label">Art<RequiredMark /></span>
        <div className="drop-row">
          {r.cover && <img className="drop-thumb" src={r.cover.url} alt="Your art" />}
          <FileButton id="start-cover" label={r.cover ? 'Choose another picture' : 'Choose a picture'} accept={PICTURE_TYPES} onFiles={add} />
        </div>
        {errors.cover && <p className="start-error">{errors.cover}</p>}
        <PictureNote picture={r.cover} set={cover => set({ cover })} />
      </div>
      <div className="start-field">
        <span className="start-label">{plural(r.songs.length, 'song')}<RequiredMark /></span>
        <SongList r={r} set={set} errors={errors} />
        {errors.songs && <p className="start-error">{errors.songs}</p>}
        {oneSong && r.songs.length > 0 ? <p className="start-hint">This is a test with one song. For more songs you need a domain of your own.</p>
          : <div className="drop-row"><FileButton id="start-songs" label={oneSong ? 'Add a song' : 'Add songs'} multiple accept={SONG_TYPES} onFiles={add} /><span className="start-hint drop-mouse">Or drag {oneSong ? 'it' : 'them'} anywhere on this page.</span></div>}
      </div>
      <TextField name="about" label={`A few words about the ${noun}`} optional multiline value={r.about}
        placeholder={`${releaseName(r) || 'Your title'} by ${r.artist.trim() || 'your name'}`} onChange={about => set({ about })} />
      <Support r={r} set={set} errors={errors} first={first} />
      <details className="start-details">
        <summary>Language and explicit lyrics (optional)</summary>
        <div className="start-field">
          <label htmlFor="start-language" className="start-label">Language of the {noun} and the texts</label>
          <select id="start-language" className="form-select" value={r.language} onChange={e => set({ language: e.target.value })}>
            {LANGUAGES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <fieldset className="start-choice">
          <legend className="start-label">Which songs have explicit lyrics?</legend>
          {r.songs.map((song, i) => (
            <label key={song.id} className="start-check">
              <input type="checkbox" checked={song.explicit} onChange={e => set({ songs: r.songs.map(one => (one.id === song.id ? { ...one, explicit: e.target.checked } : one)) })} />
              <span>{song.title || `Song ${i + 1}`}</span>
            </label>
          ))}
        </fieldset>
      </details>
    </>
  );
}
