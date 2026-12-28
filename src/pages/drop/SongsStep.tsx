import { LANGUAGES } from '../../types/feed';
import { ARTWORK_MAX_PX, ARTWORK_MIN_PX } from '../../utils/artworkSize';
import { PICTURE_TYPES, SONG_TYPES, squareCover } from '../../utils/dropFiles';
import { isAlbum, releaseName, releaseNoun, type DropCover, type DropRelease, type DropSong } from '../../utils/dropRelease';
import { RequiredHint, RequiredMark, TextField } from '../start/fields';
import { FileButton } from './FileButton';
import { SupportNote } from './SupportNote';
import { clock, plural } from './words';

export interface DropStepProps {
  r: DropRelease;
  set: (change: Partial<DropRelease>) => void;
}

function CoverNote({ cover, setCover }: { cover: DropCover | null; setCover: (cover: DropCover) => void }) {
  if (!cover) return null;
  const { width, height } = cover;
  if (width !== height) return <p className="start-note">This picture is {width} by {height} pixels. Apps want a square one.{' '}
      <button type="button" className="start-link" onClick={() => void squareCover(cover).then(square => { if (square) setCover(square); }, () => {})}>Crop it square for me</button></p>;
  if (width >= ARTWORK_MIN_PX && width <= ARTWORK_MAX_PX) return null;
  return (
    <p className="start-note">
      {cover.fromSong ? 'MSP found this art inside your song. It' : 'This art'} is {width} pixels wide. It works, but apps want {ARTWORK_MIN_PX} to {ARTWORK_MAX_PX}.
    </p>
  );
}

function SongList({ r, set, errors }: DropStepProps & { errors: Record<string, string> }) {
  const change = (id: string, part: Partial<DropSong>) => set({ songs: r.songs.map(song => (song.id === id ? { ...song, ...part } : song)) });
  const move = (i: number, by: number) => {
    const songs = [...r.songs];
    [songs[i], songs[i + by]] = [songs[i + by], songs[i]];
    set({ songs });
  };
  return (
    <ol className="drop-list">
      {r.songs.map((song, i) => {
        const id = `song-${song.id}`;
        const about = song.title || `song ${i + 1}`;
        return (
          <li key={song.id}>
            <span className="drop-no">{i + 1}</span>
            <div className="drop-list-main">
              <input id={`start-${id}`} className="form-input" aria-label={`Title of song ${i + 1}`} aria-required aria-invalid={!!errors[id]} aria-describedby={errors[id] && `start-${id}-error`}
                value={song.title} onChange={e => change(song.id, { title: e.target.value, guessed: false })} />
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
  );
}

interface SongsStepProps extends DropStepProps {
  /** Are there other releases? Then the answers about the artist change there too. */
  others: boolean;
  /** By the id of the field. Empty until the artist tries to go on. */
  errors: Record<string, string>;
  /** The free address takes one song. */
  oneSong: boolean;
  /** It was put online before, so nobody has to check what MSP read from the files. */
  known: boolean;
  add: (files: File[]) => void;
}

/** Page 1: what MSP read from the files, to correct. */
export function SongsStep({ r, set, errors, oneSong, known, add, others }: SongsStepProps) {
  const noun = releaseNoun(r);
  return (
    <>
      <p>{known ? 'You can change everything here. Nothing goes online before you say yes.' : 'MSP filled this in from your files. Correct what is wrong.'}</p>
      <RequiredHint />
      <div className="drop-pair">
        <TextField name="artist" label="Artist name" hint={others ? 'The same in all your releases.' : undefined} value={r.artist} error={errors.artist} onChange={artist => set({ artist })} />
        {isAlbum(r) && <TextField name="title" label="Album title" value={r.title} error={errors.title} onChange={title => set({ title })} />}
      </div>
      <div className="start-field">
        <span className="start-label">Art<RequiredMark /></span>
        <div className="drop-row">
          {r.cover && <img className="drop-thumb" src={r.cover.url} alt="Your art" />}
          <FileButton id="start-cover" label={r.cover ? 'Choose another picture' : 'Choose a picture'} accept={PICTURE_TYPES} onFiles={add} />
        </div>
        {errors.cover && <p className="start-error">{errors.cover}</p>}
        <CoverNote cover={r.cover} setCover={cover => set({ cover })} />
      </div>
      <div className="start-field">
        <span className="start-label">{plural(r.songs.length, 'song')}<RequiredMark /></span>
        <SongList r={r} set={set} errors={errors} />
        {errors.songs && <p className="start-error">{errors.songs}</p>}
        {oneSong && r.songs.length > 0 ? <p className="start-hint">This is a test with one song. For more songs you need a domain of your own.</p>
          : <div className="drop-row"><FileButton id="start-songs" label={oneSong ? 'Add a song' : 'Add songs'} multiple accept={SONG_TYPES} onFiles={add} /><span className="start-hint">Or drag {oneSong ? 'it' : 'them'} anywhere on this page.</span></div>}
      </div>
      <TextField name="about" label={`A few words about the ${noun}`} optional multiline value={r.about}
        placeholder={`${releaseName(r) || 'Your title'} by ${r.artist.trim() || 'your name'}`} onChange={about => set({ about })} />
      <TextField name="website" label="The band’s website" optional kind="url" placeholder="yourband.com" value={r.website} error={errors.website} onChange={website => set({ website })}
        hint={`Not the domain that you connected to Cloudflare: it only holds your files.${others ? ' This is for all your releases.' : ''} No website? Leave it empty, and MSP links to your ${noun} at podcastindex.org.`} />
      {!errors.website && <SupportNote kind="url" value={r.website} />}
      <details className="start-details">
        <summary>Let listeners support you (optional)</summary>
        {others && <p>These two are for all your releases.</p>}
        <TextField name="supportUrl" label="A support link" optional kind="url" placeholder="https://" hint="Patreon, PayPal, Ko-fi, or your shop."
          value={r.supportUrl} error={errors.supportUrl} onChange={supportUrl => set({ supportUrl })} />
        {!errors.supportUrl && <SupportNote kind="url" value={r.supportUrl} />}
        <TextField name="lightningAddress" label="A Lightning address" optional kind="email" value={r.lightning} error={errors.lightningAddress}
          hint="For small payments inside the music apps. It looks like an email address: name@wallet.com. You get 98%; MSP and the Podcast Index get 1% each. No wallet? Leave it empty, and add it later."
          onChange={lightning => set({ lightning })} />
        {!errors.lightningAddress && <SupportNote kind="address" value={r.lightning} />}
      </details>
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
