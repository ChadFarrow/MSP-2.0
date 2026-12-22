import { useEffect, useState, type ReactNode } from 'react';
import { measureMediaSize, secondsToHHMMSS } from '../../utils/audioUtils';
import { formatMegabytes } from '../../utils/enclosureSize';
import {
  artistShare, createStartSong, isWebAddress, ownAddress, releaseSongs, releaseWord, songSeconds, startShares, UNREAD_SIZE, withSong,
  type Sharer, type StartDraft, type StartSong
} from '../../utils/startFeeds';
import { normalizeFeedUrl } from '../../utils/urlValidation';
import { LoadTrouble, PicturePreview, RequiredHint, RequiredMark, TextField, type StepProps } from './fields';
import { useSettled } from './useSettled';

/** Apps for music with Value 4 Value payments, in the order that Chad gave them. */
const MUSIC_APPS = [
  { name: 'StableKraft', url: 'https://stablekraft.app' },
  { name: 'Boost Me Bitch', url: 'https://www.boostmebitch.com' },
  { name: 'V4V Music', url: 'https://v4vmusic.com' },
  { name: 'podtunes', url: 'https://podtunes.app' },
  { name: 'Fountain', url: 'https://fountain.fm' }
];

/** Before page 1: what MSP is. The words are Chad's choice (2026-12-21). */
export function Welcome() {
  return (
    <>
      <p className="start-lead">MSP is short for Music Side Project. It is a free tool that helps you put your own music in music apps, where listeners can support you directly.</p>
      <p>You do it yourself, and MSP guides you:</p>
      <ol className="start-todo">
        <li>You put your songs and your cover online, in a place that is yours.</li>
        <li>You answer a few questions here, and MSP makes your RSS feed. Music apps read that feed to find your music.</li>
        <li>You put the feed online too, and MSP tells the apps about it.</li>
      </ol>
      <p>You need no account. MSP does not keep your music, and you can move everything to another place at any time.</p>
    </>
  );
}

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

// The pressed button can be gone or moved after the change, so say where the keyboard goes on.
const focusLater = (id: string) => window.requestAnimationFrame(() => document.getElementById(id)?.focus());

interface SongProps extends StepProps {
  song: StartSong;
  /** "Song 2" on an album, for the player and the buttons. */
  name: string;
}

/** Plays the MP3, and reads its length and size into the draft. Asks for the length when it cannot. */
function SongFile({ song, name, update, errors }: SongProps) {
  const { guid } = song;
  const url = useSettled(normalizeFeedUrl(song.mp3Url));
  const [trouble, setTrouble] = useState<{ url: string; why: 'broken' | 'slow' } | null>(null);
  /** The address whose length the artist types. Kept, so that the field stays while they type. */
  const [typingFor, setTypingFor] = useState('');
  const usable = isWebAddress(url) && url === normalizeFeedUrl(song.mp3Url);
  const known = !!song.duration;
  const why = trouble?.url === url ? trouble.why : null;
  const durationError = errors[`song-${guid}-duration`];

  useEffect(() => {
    if (!usable || known) return;
    const timer = window.setTimeout(() => setTrouble(before => (before?.url === url ? before : { url, why: 'slow' })), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [usable, known, url]);

  const sized = !!song.fileSize;
  useEffect(() => {
    if (!usable || sized) return;
    // It can land after the artist has pasted another address, moved the song, or left this page.
    void measureMediaSize(url).then(bytes => {
      update(draft => withSong(draft, guid, now => (normalizeFeedUrl(now.mp3Url) === url && !now.fileSize ? { fileSize: bytes ? String(bytes) : UNREAD_SIZE } : {})));
    });
  }, [usable, sized, url, guid, update]);

  if (!usable) return null;
  const seconds = songSeconds(song.duration);
  // A stored text that is no length must bring the field back, or nobody could correct it.
  const asks = typingFor === url || (seconds === null && (known || why !== null || !!durationError));
  return (
    <div className="start-preview">
      <audio
        key={url}
        controls
        preload="metadata"
        src={url}
        aria-label={song.title.trim() || name}
        onLoadedMetadata={e => {
          const length = Math.round(e.currentTarget.duration);
          if (!Number.isFinite(length) || length < 1) return setTrouble({ url, why: 'slow' });
          setTrouble(null);
          update(draft => withSong(draft, guid, now => (normalizeFeedUrl(now.mp3Url) === url && !now.duration ? { duration: secondsToHHMMSS(length) } : {})));
        }}
        onError={() => setTrouble({ url, why: 'broken' })}
      />
      <div aria-live="polite">
        {why === 'broken' && <LoadTrouble url={url} what="song" />}
        {!known && !asks && <p className="start-hint">Reading the length…</p>}
        {seconds !== null && !asks && (
          <p className="start-hint">
            {secondsToHHMMSS(seconds).replace(/^00:0?/, '')} long{sized && song.fileSize !== UNREAD_SIZE && `, ${formatMegabytes(song.fileSize)}`}.{' '}
            <button type="button" className="start-link" onClick={() => { setTypingFor(url); focusLater(`start-song-${guid}-duration`); }}>Change the length<span className="start-sr">: {song.title.trim() || name}</span></button>
          </p>
        )}
      </div>
      {asks && (
        <TextField name={`song-${guid}-duration`} label="Length of the song" value={song.duration} error={durationError} placeholder="3:25"
          hint={why ? 'Minutes and seconds. MSP could not read it from the file.' : 'Minutes and seconds.'}
          onChange={duration => { setTypingFor(url); update(draft => withSong(draft, guid, { duration })); }} />
      )}
    </div>
  );
}

function SongFields(props: SongProps) {
  const { song, update, errors } = props;
  const { guid } = song;
  return (
    <>
      <TextField name={`song-${guid}-title`} label="Title" value={song.title} error={errors[`song-${guid}-title`]}
        onChange={title => update(draft => withSong(draft, guid, { title }))} />
      <TextField name={`song-${guid}-mp3Url`} label="Address of the MP3" kind="url" value={song.mp3Url} error={errors[`song-${guid}-mp3Url`]}
        placeholder="https://yourwebsite.com/music/song.mp3"
        // The length and the size belong to one file.
        onChange={mp3Url => update(draft => withSong(draft, guid, now =>
          ({ mp3Url, ...(normalizeFeedUrl(now.mp3Url) === normalizeFeedUrl(mp3Url) ? {} : { duration: '', fileSize: '' }) })))} />
      <SongFile {...props} />
    </>
  );
}

function ExplicitCheck({ song, update }: Pick<SongProps, 'song' | 'update'>) {
  return (
    <label className="start-check">
      <input type="checkbox" checked={song.explicit} onChange={e => { const explicit = e.target.checked; update(draft => withSong(draft, song.guid, { explicit })); }} />
      This song has explicit words
    </label>
  );
}

/** One song of an album, with its place in the order. */
function AlbumSong(props: SongProps & { index: number }) {
  const { song, name, index, draft, update, errors } = props;
  const { guid } = song;
  const [asksCover, setAsksCover] = useState(false);
  const label = song.title.trim() || name;
  const last = draft.songs.length - 1;
  const move = (by: -1 | 1) => {
    update(now => {
      const songs = [...now.songs];
      const from = songs.findIndex(one => one.guid === guid);
      const to = from + by;
      if (from < 0 || to < 0 || to >= songs.length) return {};
      [songs[from], songs[to]] = [songs[to], songs[from]];
      return { songs };
    });
    // The same button, unless the song has reached the end and that button is off now.
    const up = by === -1 ? index - 1 > 0 : index + 1 === last;
    focusLater(`start-song-${guid}-${up ? 'up' : 'down'}`);
  };
  const takeOut = () => {
    if ((song.title + song.mp3Url + song.coverUrl).trim() && !window.confirm(`Take ${label} out of the album? Its answers are lost.`)) return;
    update(now => ({ songs: now.songs.filter(one => one.guid !== guid) }));
    focusLater('start-add-song');
  };
  return (
    <fieldset className="start-album-song">
      <legend>{name}</legend>
      <SongFields {...props} />
      {song.coverUrl || asksCover
        ? (
          <>
            <TextField name={`song-${guid}-coverUrl`} label="Its own cover" optional kind="url" value={song.coverUrl} error={errors[`song-${guid}-coverUrl`]}
              placeholder="https://yourwebsite.com/music/song-cover.jpg" hint="The address of a square picture. Leave it empty to use the cover of the album."
              onChange={coverUrl => { setAsksCover(true); update(now => withSong(now, guid, { coverUrl })); }} />
            <PicturePreview url={song.coverUrl} alt={`The cover of ${label}`} cover />
          </>
        )
        : (
          <button type="button" className="start-link" onClick={() => { setAsksCover(true); focusLater(`start-song-${guid}-coverUrl`); }}>
            Give this song its own cover<span className="start-sr">: {label}</span>
          </button>
        )}
      <ExplicitCheck song={song} update={update} />
      {last > 0 && (
        <div className="start-song-tools">
          <button id={`start-song-${guid}-up`} type="button" className="btn btn-secondary btn-small" disabled={index === 0} onClick={() => move(-1)}>Move up<span className="start-sr">: {label}</span></button>
          <button id={`start-song-${guid}-down`} type="button" className="btn btn-secondary btn-small" disabled={index === last} onClick={() => move(1)}>Move down<span className="start-sr">: {label}</span></button>
          <button type="button" className="btn btn-secondary btn-small" onClick={takeOut}>Take out<span className="start-sr">: {label}</span></button>
        </div>
      )}
    </fieldset>
  );
}

export function MusicStep(props: StepProps) {
  const { draft, update, errors } = props;
  const word = releaseWord(draft);
  const kinds: [StartDraft['kind'], string][] = [['song', 'One song'], ['album', 'An album, or an EP']];
  const addSong = () => {
    const song = createStartSong();
    update(now => ({ songs: [...now.songs, song] }));
    focusLater(`start-song-${song.guid}-title`);
  };
  const about = (
    <>
      <TextField name="coverUrl" label={`Address of the ${draft.kind === 'album' ? 'album cover' : 'cover'}`} kind="url" value={draft.coverUrl} error={errors.coverUrl}
        placeholder="https://yourwebsite.com/music/cover.jpg" onChange={coverUrl => update({ coverUrl })} />
      <PicturePreview url={draft.coverUrl} alt={`The cover of your ${word}`} cover />
      <TextField name="releaseText" label={`A few sentences about the ${word}`} multiline value={draft.releaseText} error={errors.releaseText}
        onChange={releaseText => update({ releaseText })} hint="Who plays on it, or what it is about. Music apps show this text." />
    </>
  );
  return (
    <>
      <RequiredHint />
      <fieldset className="start-choice" aria-describedby={errors.kind && 'start-kind-error'}>
        <legend className="start-label">What do you put online?<RequiredMark /></legend>
        {kinds.map(([kind, label], i) => (
          <label key={kind} className="start-check">
            <input id={i === 0 ? 'start-kind' : undefined} type="radio" name="kind" required checked={draft.kind === kind} onChange={() => update({ kind })} />
            {label}
          </label>
        ))}
        {errors.kind && <p id="start-kind-error" className="start-error">{errors.kind}</p>}
      </fieldset>
      {draft.kind === 'song' && (
        <>
          <SongFields {...props} song={draft.songs[0]} name="Your song" />
          {about}
          <ExplicitCheck song={draft.songs[0]} update={update} />
        </>
      )}
      {draft.kind === 'album' && (
        <>
          <TextField name="albumTitle" label="Title of the album" value={draft.albumTitle} error={errors.albumTitle} onChange={albumTitle => update({ albumTitle })} />
          {about}
          <h2>The songs</h2>
          <p className="start-hint">Put them in the order of the album.</p>
          {draft.songs.map((song, i) => <AlbumSong key={song.guid} {...props} song={song} index={i} name={`Song ${i + 1}`} />)}
          <button id="start-add-song" type="button" className="btn btn-secondary" onClick={addSong}>Add another song</button>
        </>
      )}
    </>
  );
}

interface SharersProps {
  sharers: Sharer[];
  change: (edit: (now: Sharer[]) => Sharer[]) => void;
  errors: Record<string, string>;
  paid: boolean;
  /** Names the "add" button: one list for the release, and one for each song that has its own. */
  id: string;
  /** The song that this list is for. Nothing for the list of the release. */
  song?: string;
  children?: ReactNode;
}

/** The people who share a payment, and what is left for the artist. */
function SharerList({ sharers, change, errors, paid, id, song, children }: SharersProps) {
  const edit = (which: string, part: Partial<Sharer>) =>
    change(now => now.map(sharer => (sharer.id === which ? { ...sharer, ...part } : sharer)));
  const share = artistShare(sharers);
  const shares = [
    ...startShares(sharers).filter(({ percent }) => percent > 0).map(({ name, percent }) => `${percent}% to ${name || 'a person with no name yet'}`),
    '1% to MSP 2.0'
  ].join(', ');
  const addPerson = () => {
    const sharer = { id: crypto.randomUUID(), name: '', address: '', percent: '' };
    change(now => [...now, sharer]);
    focusLater(`start-sharer-${sharer.id}-name`);
  };
  const takeOut = (which: string) => {
    change(now => now.filter(sharer => sharer.id !== which));
    focusLater(paid ? `start-add-${id}` : 'start-lightningAddress');
  };
  return (
    <>
      {sharers.map((sharer, i) => (
        <fieldset key={sharer.id} className="start-sharer">
          <legend>Person {i + 1}</legend>
          <TextField name={`sharer-${sharer.id}-name`} label="Name" value={sharer.name} error={errors[`sharer-${sharer.id}-name`]}
            onChange={name => edit(sharer.id, { name })} />
          <TextField name={`sharer-${sharer.id}-address`} label="Lightning address" kind="email" value={sharer.address}
            error={errors[`sharer-${sharer.id}-address`]} onChange={address => edit(sharer.id, { address })} />
          <TextField name={`sharer-${sharer.id}-percent`} label="Percent" kind="numeric" value={sharer.percent}
            error={errors[`sharer-${sharer.id}-percent`]} onChange={percent => edit(sharer.id, { percent })} />
          <button type="button" className="btn btn-secondary btn-small" onClick={() => takeOut(sharer.id)}>
            Take out {sharer.name.trim() || `person ${i + 1}`}
          </button>
        </fieldset>
      ))}
      <div className="start-song-tools">
        <button id={`start-add-${id}`} type="button" className="btn btn-secondary btn-small" onClick={addPerson}>
          {sharers.length > 0 ? 'Add another person' : 'Share with other people'}{song && <span className="start-sr">: {song}</span>}
        </button>
        {children}
      </div>
      {paid && (
        <p className="start-result" aria-live="polite">
          Of each payment, <strong>{share > 0 ? `${share}% goes to you` : 'nothing is left for you'}</strong>, {shares} and 1% to Podcast Index.
        </p>
      )}
    </>
  );
}

/** A song of an album: it shares as the album does, until the artist gives it its own list. */
function SongShares({ song, name, draft, update, errors, paid }: SongProps & { paid: boolean }) {
  const label = song.title.trim() || name;
  const own = song.sharers;
  const open = () => {
    // Most songs differ in one person, so start from the list of the album.
    update(now => withSong(now, song.guid, { sharers: now.sharers.map(sharer => ({ ...sharer, id: crypto.randomUUID() })) }));
    focusLater(`start-add-song-${song.guid}`);
  };
  const close = () => {
    const list = (sharers: Sharer[]) => JSON.stringify(startShares(sharers));
    if (own?.length && list(own) !== list(draft.sharers) && !window.confirm(`Use the shares of the album for ${label}? The people that you typed for this song are lost.`)) return;
    update(now => withSong(now, song.guid, { sharers: null }));
    focusLater(`start-own-${song.guid}`);
  };
  return (
    <li className="start-song-shares">
      <h3>{label}</h3>
      {own
        ? (
          <SharerList sharers={own} errors={errors} paid={paid} id={`song-${song.guid}`} song={label}
            change={edit => update(now => withSong(now, song.guid, one => ({ sharers: edit(one.sharers ?? []) })))}>
            <button type="button" className="btn btn-secondary btn-small" onClick={close}>Use the shares of the album<span className="start-sr">: {label}</span></button>
          </SharerList>
        )
        : (
          <p>
            {draft.sharers.length > 0 ? 'The same people as on the album.' : 'The same as on the album.'}{' '}
            <button id={`start-own-${song.guid}`} type="button" className="start-link" onClick={open}>Give it its own shares<span className="start-sr">: {label}</span></button>
          </p>
        )}
    </li>
  );
}

export function SupportStep(props: StepProps) {
  const { draft, update, errors } = props;
  const paid = !!ownAddress(draft);
  const songs = draft.kind === 'album' ? releaseSongs(draft) : [];
  const shared = draft.sharers.length > 0 || songs.some(song => song.sharers?.length);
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
      {(paid || shared) && (
        <section className="start-share">
          <h2>Who gets what</h2>
          <SharerList sharers={draft.sharers} errors={errors} paid={paid} id="person" change={edit => update(now => ({ sharers: edit(now.sharers) }))} />
          {paid && <p className="start-hint">The two small parts keep this free tool and Podcast Index running. You can change them in the editor.</p>}
          {(songs.length > 1 || songs.some(song => song.sharers)) && (
            <>
              <h2>Does a song have other people on it?</h2>
              <ul className="start-songs">
                {songs.map((song, i) => <SongShares key={song.guid} {...props} song={song} name={`Song ${i + 1}`} paid={paid} />)}
              </ul>
            </>
          )}
        </section>
      )}
    </>
  );
}
