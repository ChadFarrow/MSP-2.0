import { PICTURE_TYPES } from '../../utils/dropFiles';
import { RequiredHint, TextField } from '../start/fields';
import { FileButton } from './FileButton';
import { PictureNote } from './PictureNote';
import type { DropStepProps } from './SongsStep';
import { SupportNote } from './SupportNote';

interface ArtistStepProps extends DropStepProps {
  /** By the id of the field. */
  errors: Record<string, string>;
  setPhoto: (files: File[]) => void;
}

/** The artist page: what is about the artist, and so the same for every release. In the feeds it is the publisher feed. */
export function ArtistStep({ r, set, errors, setPhoto }: ArtistStepProps) {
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
      <TextField name="supportUrl" label="A support link" optional kind="url" placeholder="https://" hint="Patreon, PayPal, Ko-fi, or your shop."
        value={r.supportUrl} error={errors.supportUrl} onChange={supportUrl => set({ supportUrl })} />
      {!errors.supportUrl && <SupportNote kind="url" value={r.supportUrl} />}
      <TextField name="lightningAddress" label="A Lightning address" optional kind="email" value={r.lightning} error={errors.lightningAddress}
        hint="For small payments inside the music apps. It looks like an email address: name@wallet.com. You get 98%; MSP and the Podcast Index get 1% each. No wallet? Leave it empty, and add it later."
        onChange={lightning => set({ lightning })} />
      {!errors.lightningAddress && <SupportNote kind="address" value={r.lightning} />}
    </>
  );
}
