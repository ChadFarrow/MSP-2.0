import { PICTURE_TYPES } from '../../utils/dropFiles';
import { RequiredHint, TextField } from '../start/fields';
import { FileButton } from './FileButton';
import { PictureNote } from './PictureNote';
import type { DropStepProps } from './SongsStep';
import { SupportFields } from './SupportFields';
import { SupportNote } from './SupportNote';

interface ArtistStepProps extends DropStepProps {
  /** By the id of the field. */
  errors: Record<string, string>;
  setPhoto: (files: File[]) => void;
  /** The releases with support of their own, by title: a change here does not reach them. */
  apart: string[];
}

/** The artist page: what is about the artist, and so the same for every release. In the feeds it is the publisher feed. */
export function ArtistStep({ r, set, errors, setPhoto, apart }: ArtistStepProps) {
  return (
    <>
      <p>This page is about you. Music apps can show it with all your releases.</p>
      <RequiredHint />
      <TextField name="artist" label="Artist name" value={r.artist} error={errors.artist} onChange={artist => set({ artist })} />
      <div className="start-field">
        <span className="start-label">Your photo <span className="start-optional">(optional)</span></span>
        <div className="drop-row">
          {r.photo && <img className="drop-thumb" src={r.photo.url} alt="Your photo" />}
          <FileButton id="start-photo" label={r.photo ? 'Choose another photo' : 'Choose a photo'} accept={PICTURE_TYPES} onFiles={setPhoto} />
          {r.photo && <button type="button" className="start-link" onClick={() => set({ photo: null })}>Take it out</button>}
        </div>
        {!r.photo && <p className="start-hint">A square picture of the artist or the band, or your logo. Without one, apps get the art of your newest release.</p>}
        <PictureNote picture={r.photo} set={photo => set({ photo })} />
      </div>
      <TextField name="artistText" label="A few words about you" optional multiline value={r.artistText} placeholder={`Music by ${r.artist.trim() || 'your name'}`} onChange={artistText => set({ artistText })} />
      <TextField name="website" label="Your website" optional kind="url" placeholder="yourband.com" value={r.website} error={errors.website} onChange={website => set({ website })}
        hint="Not the domain that you connected to Cloudflare: it only holds your files. No website? Leave it empty, and MSP links to your music at podcastindex.org." />
      {!errors.website && <SupportNote kind="url" value={r.website} />}
      <SupportFields supportUrl={r.supportUrl} lightning={r.lightning} set={set} errors={errors} />
      <p className="start-hint">MSP puts the support link and the Lightning address in all your music too.{apart.length > 0 && ` Not in ${apart.map(name => `“${name}”`).join(', ')}: you typed something else there.`}</p>
    </>
  );
}
