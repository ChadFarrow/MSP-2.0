import { useEffect, useState } from 'react';
import { measureMediaSize, secondsToHHMMSS } from '../../utils/audioUtils';
import { formatMegabytes } from '../../utils/enclosureSize';
import { artistShare, isWebAddress, songSeconds, startShares, UNREAD_SIZE, type Sharer } from '../../utils/startFeeds';
import { normalizeFeedUrl } from '../../utils/urlValidation';
import { LoadTrouble, PicturePreview, RequiredHint, TextField, type StepProps } from './fields';
import { useSettled } from './useSettled';

/** Apps for music with Value 4 Value payments, in the order that Chad gave them. */
const MUSIC_APPS = [
  { name: 'StableKraft', url: 'https://stablekraft.app' },
  { name: 'Boost Me Bitch', url: 'https://www.boostmebitch.com' },
  { name: 'V4V Music', url: 'https://v4vmusic.com' },
  { name: 'podtunes', url: 'https://podtunes.app' },
  { name: 'Fountain', url: 'https://fountain.fm' }
];

export function NeedStep() {
  return (
    <>
      <p className="start-lead">This is a guide. It helps you put your song or album in music apps yourself, step by step. Listeners can support you directly in these apps:</p>
      <ul className="start-apps">
        {MUSIC_APPS.map(({ name, url }) => <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{name}</a></li>)}
      </ul>
      <p>You need these files, and they must be online already:</p>
      <div className="start-cards">
        <section className="start-card">
          <h2>MP3s</h2>
          <p>One for each finished song.</p>
        </section>
        <section className="start-card">
          <h2>A square cover</h2>
          <p>A JPG or PNG, 1400 to 3000 pixels wide.</p>
        </section>
      </div>
      <p><strong>Online</strong> means that each file has its own address, such as <code>https://yourwebsite.com/music/song.mp3</code>. Paste the address in a browser: the song plays, or you see only the picture.</p>
      <details className="start-details">
        <summary>Not online yet?</summary>
        <p>Put them in one of these places, then come back. Your answers stay in this browser.</p>
        <ul>
          <li><strong>Your own website.</strong> Upload them with the file manager of your website.</li>
          <li>
            <strong>Storage that you own,</strong> such as Cloudflare R2. <a href="/start/r2">Read the guide for R2</a>.
            <br />Others that work the same way:
            <ul>
              <li>DigitalOcean Spaces</li>
              <li>Backblaze B2</li>
            </ul>
          </li>
        </ul>
        <p><strong>Your RSS feed goes in the same place.</strong> Music apps read it to find your music. You get it at the end of these pages, as two small files to upload.</p>
      </details>
      <p>You need no account. MSP does not keep your music, and you can move everything to another place at any time.</p>
    </>
  );
}

export function YouStep({ draft, update, errors }: StepProps) {
  return (
    <>
      <RequiredHint />
      <TextField name="artistName" label="Artist name" value={draft.artistName} error={errors.artistName}
        onChange={artistName => update({ artistName })} hint="The name that listeners see. A band name is fine." />
      <TextField name="artistText" label="A few words about you" optional multiline value={draft.artistText}
        onChange={artistText => update({ artistText })} />
      <TextField name="photoUrl" label="Artist photo" optional kind="url" value={draft.photoUrl} error={errors.photoUrl}
        onChange={photoUrl => update({ photoUrl })} placeholder="https://yourwebsite.com/artist-photo.jpg"
        hint="A picture of you or your band, for your artist page. Paste its address. The cover of your music comes on the next page. With no photo, your artist page shows that cover." />
      <PicturePreview url={draft.photoUrl} alt="Your artist photo" />
      <TextField name="website" label="Your website" optional kind="url" value={draft.website} error={errors.website}
        onChange={website => update({ website })} placeholder="https://yourwebsite.com" hint="Your page on a social network works too." />
    </>
  );
}

const SLOW_MS = 12_000;

/** Plays the MP3, and reads its length and size into the draft. Asks for the length when it cannot. */
function SongFile({ draft, update, errors }: StepProps) {
  const url = useSettled(normalizeFeedUrl(draft.mp3Url));
  const [trouble, setTrouble] = useState<{ url: string; why: 'broken' | 'slow' } | null>(null);
  /** The address whose length the artist types. Kept, so that the field stays while they type. */
  const [typingFor, setTypingFor] = useState('');
  const usable = isWebAddress(url) && url === normalizeFeedUrl(draft.mp3Url);
  const known = !!draft.duration;
  const why = trouble?.url === url ? trouble.why : null;

  useEffect(() => {
    if (!usable || known) return;
    const timer = window.setTimeout(() => setTrouble(before => (before?.url === url ? before : { url, why: 'slow' })), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [usable, known, url]);

  const sized = !!draft.fileSize;
  useEffect(() => {
    if (!usable || sized) return;
    // It can land after the artist has pasted another address, or left this page.
    void measureMediaSize(url).then(bytes => {
      update(now => (normalizeFeedUrl(now.mp3Url) === url && !now.fileSize ? { fileSize: bytes ? String(bytes) : UNREAD_SIZE } : {}));
    });
  }, [usable, sized, url, update]);

  if (!usable) return null;
  const seconds = songSeconds(draft.duration);
  // A stored text that is no length must bring the field back, or nobody could correct it.
  const asks = typingFor === url || (seconds === null && (known || why !== null || !!errors.duration));
  return (
    <div className="start-preview">
      <audio
        key={url}
        controls
        preload="metadata"
        src={url}
        aria-label="Your song"
        onLoadedMetadata={e => {
          const length = Math.round(e.currentTarget.duration);
          if (!Number.isFinite(length) || length < 1) return setTrouble({ url, why: 'slow' });
          setTrouble(null);
          update(now => (normalizeFeedUrl(now.mp3Url) === url && !now.duration ? { duration: secondsToHHMMSS(length) } : {}));
        }}
        onError={() => setTrouble({ url, why: 'broken' })}
      />
      <div aria-live="polite">
        {why === 'broken' && <LoadTrouble url={url} what="song" />}
        {!known && !asks && <p className="start-hint">Reading the length…</p>}
        {seconds !== null && !asks && (
          <p className="start-hint">
            {secondsToHHMMSS(seconds).replace(/^00:0?/, '')} long{sized && draft.fileSize !== UNREAD_SIZE && `, ${formatMegabytes(draft.fileSize)}`}.{' '}
            <button type="button" className="start-link" onClick={() => setTypingFor(url)}>Change the length</button>
          </p>
        )}
      </div>
      {asks && (
        <TextField name="duration" label="Length of the song" value={draft.duration} error={errors.duration} placeholder="3:25"
          hint={why ? 'Minutes and seconds. MSP could not read it from the file.' : 'Minutes and seconds.'}
          onChange={duration => { setTypingFor(url); update({ duration }); }} />
      )}
    </div>
  );
}

export function SongStep(props: StepProps) {
  const { draft, update, errors } = props;
  return (
    <>
      <RequiredHint />
      <TextField name="songTitle" label="Title" value={draft.songTitle} error={errors.songTitle} onChange={songTitle => update({ songTitle })} />
      <TextField name="mp3Url" label="Address of the MP3" kind="url" value={draft.mp3Url} error={errors.mp3Url}
        placeholder="https://yourwebsite.com/music/song.mp3"
        // The length and the size belong to one file.
        onChange={mp3Url => update(now => ({ mp3Url, ...(normalizeFeedUrl(now.mp3Url) === normalizeFeedUrl(mp3Url) ? {} : { duration: '', fileSize: '' }) }))} />
      <SongFile {...props} />
      <TextField name="coverUrl" label="Address of the cover" kind="url" value={draft.coverUrl} error={errors.coverUrl}
        placeholder="https://yourwebsite.com/music/cover.jpg" onChange={coverUrl => update({ coverUrl })} />
      <PicturePreview url={draft.coverUrl} alt="The cover of your song" cover />
      <TextField name="songText" label="A few sentences about the song" multiline value={draft.songText} error={errors.songText}
        onChange={songText => update({ songText })} hint="Who plays on it, or what it is about. Music apps show this text." />
      <label className="start-check">
        <input type="checkbox" checked={draft.explicit} onChange={e => update({ explicit: e.target.checked })} />
        This song has explicit words
      </label>
    </>
  );
}

export function SupportStep({ draft, update, errors }: StepProps) {
  const change = (id: string, part: Partial<Sharer>) =>
    update(now => ({ sharers: now.sharers.map(sharer => (sharer.id === id ? { ...sharer, ...part } : sharer)) }));
  const paid = !!draft.lightningAddress.trim();
  const share = artistShare(draft);
  const shares = [
    ...startShares(draft).filter(({ percent }) => percent > 0).map(({ name, percent }) => `${percent}% to ${name || 'a person with no name yet'}`),
    '1% to MSP 2.0'
  ].join(', ');
  // The pressed button can be gone after the change, so say where the keyboard goes on.
  const focusLater = (id: string) => window.requestAnimationFrame(() => document.getElementById(id)?.focus());
  const addPerson = () => {
    const id = crypto.randomUUID();
    update(now => ({ sharers: [...now.sharers, { id, name: '', address: '', percent: '' }] }));
    focusLater(`start-sharer-${id}-name`);
  };
  const takeOut = (id: string) => {
    update(now => ({ sharers: now.sharers.filter(sharer => sharer.id !== id) }));
    focusLater(paid ? 'start-add-person' : 'start-lightningAddress');
  };
  return (
    <>
      <p className="start-lead">How can listeners support you? Use one, both or none. You can add them later.</p>
      <div className="start-cards">
        <section className="start-card">
          <h2>A support link</h2>
          <p>Your page on Patreon or PayPal, or your shop. Apps show it as a button.</p>
          <TextField name="supportUrl" label="Address of the page" optional kind="url" value={draft.supportUrl} error={errors.supportUrl}
            placeholder="https://patreon.com/you" onChange={supportUrl => update({ supportUrl })} />
        </section>
        <section className="start-card">
          <h2>A Lightning address</h2>
          <p>Listeners send small Bitcoin payments from the music app, straight to your wallet.</p>
          <TextField name="lightningAddress" label="Your Lightning address" optional kind="email" value={draft.lightningAddress} error={errors.lightningAddress}
            placeholder="you@wallet.com" onChange={lightningAddress => update({ lightningAddress })} />
        </section>
      </div>
      {(paid || draft.sharers.length > 0) && (
        <section className="start-share">
          <h2>Who gets what</h2>
          {draft.sharers.map((sharer, i) => (
            <fieldset key={sharer.id} className="start-sharer">
              <legend>Person {i + 1}</legend>
              <TextField name={`sharer-${sharer.id}-name`} label="Name" value={sharer.name} error={errors[`sharer-${sharer.id}-name`]}
                onChange={name => change(sharer.id, { name })} />
              <TextField name={`sharer-${sharer.id}-address`} label="Lightning address" kind="email" value={sharer.address}
                error={errors[`sharer-${sharer.id}-address`]} onChange={address => change(sharer.id, { address })} />
              <TextField name={`sharer-${sharer.id}-percent`} label="Percent" kind="numeric" value={sharer.percent}
                error={errors[`sharer-${sharer.id}-percent`]} onChange={percent => change(sharer.id, { percent })} />
              <button type="button" className="btn btn-secondary btn-small" onClick={() => takeOut(sharer.id)}>
                Take out {sharer.name.trim() || `person ${i + 1}`}
              </button>
            </fieldset>
          ))}
          <button id="start-add-person" type="button" className="btn btn-secondary btn-small" onClick={addPerson}>
            {draft.sharers.length > 0 ? 'Add another person' : 'Share with other people'}
          </button>
          {paid && (
            <>
              <p className="start-result" aria-live="polite">
                Of each payment, <strong>{share > 0 ? `${share}% goes to you` : 'nothing is left for you'}</strong>, {shares} and 1% to Podcast Index.
              </p>
              <p className="start-hint">The two small parts keep this free tool and the song index running. You can change them in the editor.</p>
            </>
          )}
        </section>
      )}
    </>
  );
}
