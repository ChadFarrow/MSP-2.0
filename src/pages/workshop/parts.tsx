/* eslint-disable react-refresh/only-export-components -- a try-out branch: one file for all shared parts */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ARTWORK_MAX_PX, ARTWORK_MIN_PX } from '../../utils/artworkSize';
import { downloadBlob } from './download';
import { RequiredMark } from '../start/fields';
import { Cloudflare } from './Cloudflare';
import {
  clock, coverFileName, emptyRelease, folderName, folderUrl, isSingle, makeBundle, openInEditor, plural, problemOf, readFiles, releaseName,
  SAMPLE, songFileName, withFound, word, type Cover, type Found, type Release
} from './model';

export function DemoBar({ index = false }: { index?: boolean }) {
  return (
    <div className="ws-bar">
      <strong>Try-out</strong>
      <span>Nothing is sent or published. Your files stay on your computer.</span>
      {!index && <a href="/">All try-outs</a>}
      <a href="https://musicsideproject.com" target="_blank" rel="noopener noreferrer">The real MSP ↗</a>
    </div>
  );
}

export type Part = 'artist' | 'title' | 'cover' | 'about' | 'songs' | 'support';

export const PART_NAMES: Record<Part, string> = {
  songs: 'Songs', artist: 'Artist name', title: 'Title', cover: 'Cover', about: 'A few words', support: 'Support button'
};

/** What is still a sample. Empty means sample, so a sample text can never get into a file. */
export const sampleParts = (r: Release): Part[] => [
  ...(r.songs.length === 0 ? ['songs' as const] : []),
  ...(!r.artist.trim() ? ['artist' as const] : []),
  ...(!releaseName(r) ? ['title' as const] : []),
  ...(!r.cover ? ['cover' as const] : []),
  ...(!r.about.trim() ? ['about' as const] : []),
  ...(!r.noSupport && !r.supportUrl.trim() && !r.lightning.trim() ? ['support' as const] : [])
];

/** The release as a music app could show it. With onPick, each part is a button. */
export function AlbumView({ r, sample = false, picked, onPick }: { r: Release; sample?: boolean; picked?: Part | null; onPick?: (part: Part) => void }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const left = sample ? sampleParts(r) : [];
  const own = r.songs.map(song => ({ id: song.id, title: song.title, seconds: song.seconds, url: song.url }));
  const songs = own.length > 0 || !sample ? own : SAMPLE.songs.map(song => ({ id: song.file, title: song.title, seconds: song.seconds, url: `/workshop/${encodeURIComponent(song.file)}` }));
  const current = songs.find(song => song.id === now) ?? null;
  const url = current?.url;

  useEffect(() => {
    if (url && audio.current) void audio.current.play().catch(() => setPlaying(false));
  }, [url]);

  const toggle = (id: string) => {
    const player = audio.current;
    if (id !== now || !player) { setTime(0); setNow(id); return; }
    if (player.paused) void player.play().catch(() => setPlaying(false));
    else player.pause();
  };
  const ended = () => {
    const next = songs[songs.findIndex(song => song.id === now) + 1];
    if (next) { setTime(0); setNow(next.id); } else setPlaying(false);
  };

  const spot = (part: Part, className: string, content: ReactNode) => {
    if (!onPick) return <div className={className}>{content}</div>;
    const isSample = left.includes(part);
    return (
      <button type="button" id={`ws-part-${part}`} className={`ws-spot ${className}${isSample ? ' ws-is-sample' : ''}${picked === part ? ' ws-picked' : ''}`}
        aria-pressed={picked === part} aria-label={`Change: ${PART_NAMES[part]}${isSample ? ' (sample)' : ''}`} onClick={() => onPick(part)}>
        {content}
        {isSample && <span className="ws-tag" aria-hidden="true">Sample</span>}
      </button>
    );
  };

  const cover = r.cover?.url ?? (sample ? SAMPLE.cover : null);
  const title = releaseName(r) || (sample ? SAMPLE.title : 'Your title');
  const about = r.about.trim() || (sample ? SAMPLE.about : '');
  const hasSupport = !!(r.supportUrl.trim() || r.lightning.trim());
  return (
    <div className="ws-app">
      <div className="ws-app-top">
        {spot('cover', 'ws-app-cover', cover ? <img src={cover} alt="The cover" /> : <span className="ws-no-cover">No cover yet</span>)}
        <div className="ws-app-words">
          {spot('title', `ws-app-title${releaseName(r) || sample ? '' : ' ws-dim'}`, title)}
          {spot('artist', `ws-app-artist${r.artist.trim() || sample ? '' : ' ws-dim'}`, r.artist.trim() || (sample ? SAMPLE.artist : 'Your name'))}
          <p className="ws-app-count">{isSingle(r) ? 'Song' : 'Album'}, {plural(songs.length, 'song')}, {clock(songs.reduce((sum, song) => sum + song.seconds, 0))}</p>
          {(onPick || hasSupport) && spot('support', `ws-app-support${r.noSupport ? ' ws-dim' : ''}`, r.noSupport ? 'No support button' : '♥ Support')}
        </div>
      </div>
      {about && spot('about', 'ws-app-about', about)}
      <div className={`ws-app-songs${picked === 'songs' ? ' ws-picked' : ''}`}>
        {onPick && spot('songs', 'ws-app-songs-head', <>Songs <span className="ws-change">Change</span></>)}
        <ol>
          {songs.map((song, i) => (
            <li key={song.id} className={song.id === now ? 'ws-now' : undefined}>
              <button type="button" className="ws-play" onClick={() => toggle(song.id)} aria-label={`${song.id === now && playing ? 'Pause' : 'Play'}: ${song.title || `song ${i + 1}`}`}>
                {song.id === now && playing ? '❚❚' : '▶'}
              </button>
              <span className="ws-song-title">{song.title || 'No title'}</span>
              <span className="ws-song-time">{clock(song.seconds)}</span>
            </li>
          ))}
        </ol>
      </div>
      <div className="ws-player" aria-hidden={!current}>
        <span>{current ? `${current.title || 'No title'}` : 'Press ▶ to play a song'}</span>
        <progress max={current?.seconds || 1} value={current ? Math.min(time, current.seconds) : 0} />
      </div>
      <audio ref={audio} src={url} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={ended} onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
    </div>
  );
}

/** Reads files into the release. `add` can run again while the first files are still being read. */
export function useRelease() {
  const [r, setR] = useState<Release>(emptyRelease);
  const [busy, setBusy] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const latest = useRef(r);
  useEffect(() => { latest.current = r; }, [r]);
  const set = useCallback((change: Partial<Release>) => setR(before => ({ ...before, ...change })), []);
  const add = useCallback(async (files: File[] | Promise<File[]>): Promise<Found | null> => {
    setBusy(n => n + 1);
    try {
      const found = await readFiles(await files, latest.current.songs);
      setR(before => withFound(before, found));
      setNotes(found.notes.length === 0 && found.songs.length === 0 && !found.cover ? ['MSP found no song and no picture there.'] : found.notes);
      return found;
    } catch {
      setNotes(['MSP could not read these files. Choose them again.']);
      return null;
    } finally {
      setBusy(n => n - 1);
    }
  }, []);

  // The files are only in the memory of this page.
  const hasFiles = r.songs.length > 0;
  useEffect(() => {
    if (!hasFiles) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [hasFiles]);
  return { r, set, add, busy: busy > 0, notes };
}

export function FileButton({ label, accept, multiple = false, primary = false, onFiles }: { label: string; accept: string; multiple?: boolean; primary?: boolean; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`} onClick={() => input.current?.click()}>{label}</button>
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden
        onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length > 0) onFiles(files); }} />
    </>
  );
}
export const PICTURES = 'image/jpeg,image/png';
export const MUSIC = 'audio/*,.mp3,.m4a,.flac,.wav,.ogg,.opus,.aiff';

export function CoverNote({ cover }: { cover: Cover | null }) {
  if (!cover) return null;
  const { width, height } = cover;
  if (width !== height) return <p className="start-note">This picture is {width} by {height} pixels. Apps cut a picture that is not square.</p>;
  if (width < ARTWORK_MIN_PX) return <p className="start-note">{cover.fromSong ? 'MSP found this cover inside your song. It' : 'This cover'} is small: {width} pixels wide. It works, but apps want {ARTWORK_MIN_PX} to {ARTWORK_MAX_PX}. Choose a bigger one if you have it.</p>;
  return null;
}

/** Song titles, order and removal. The same list in both try-outs. */
export function SongList({ r, set, tried }: { r: Release; set: (change: Partial<Release>) => void; tried: boolean }) {
  const move = (i: number, by: number) => {
    const songs = [...r.songs];
    [songs[i], songs[i + by]] = [songs[i + by], songs[i]];
    set({ songs });
  };
  return (
    <ol className="ws-list">
      {r.songs.map((song, i) => (
        <li key={song.id}>
          <span className="ws-no">{i + 1}</span>
          <div className="ws-list-main">
            <input id={`start-song-${song.id}`} className="form-input" aria-label={`Title of song ${i + 1}`} aria-invalid={tried && !song.title.trim()} value={song.title}
              onChange={e => set({ songs: r.songs.map(one => (one.id === song.id ? { ...one, title: e.target.value, guessed: false } : one)) })} />
            {tried && !song.title.trim() && <p className="start-error">Type the title of the song.</p>}
            {song.guessed && (
              <p className="ws-guess">Is this title right? MSP took it from the file name.{' '}
                <button type="button" className="start-link" onClick={() => set({ songs: r.songs.map(one => (one.id === song.id ? { ...one, guessed: false } : one)) })}>Yes, it is right</button>
              </p>
            )}
          </div>
          <span className="ws-song-time">{clock(song.seconds)}</span>
          <span className="ws-tools">
            <button type="button" className="ws-tool" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move up: ${song.title}`}>↑</button>
            <button type="button" className="ws-tool" disabled={i === r.songs.length - 1} onClick={() => move(i, 1)} aria-label={`Move down: ${song.title}`}>↓</button>
            <button type="button" className="ws-tool" onClick={() => set({ songs: r.songs.filter(one => one.id !== song.id) })} aria-label={`Take out: ${song.title}`}>✕</button>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function SupportFields({ r, set }: { r: Release; set: (change: Partial<Release>) => void }) {
  const urlProblem = r.supportUrl.trim() && problemOf(r, 'support', 'supportUrl');
  const payProblem = r.lightning.trim() && problemOf(r, 'support', 'lightningAddress');
  return (
    <>
      <div className="start-field">
        <label className="start-label" htmlFor="start-supportUrl">A support link <span className="start-optional">(optional)</span></label>
        <p className="start-hint">Patreon, PayPal, Ko-fi, or your shop.</p>
        <input id="start-supportUrl" className="form-input" inputMode="url" placeholder="https://" value={r.supportUrl} onChange={e => set({ supportUrl: e.target.value, noSupport: false })} />
        {urlProblem && <p className="start-error">{urlProblem}</p>}
      </div>
      <div className="start-field">
        <label className="start-label" htmlFor="start-lightningAddress">A Lightning address <span className="start-optional">(optional)</span></label>
        <p className="start-hint">For small payments inside the music apps. It looks like an email address: name@wallet.com. You get 98%; MSP 2.0 and Podcast Index get 1% each. No wallet? Leave it empty, and add it later.</p>
        <input id="start-lightningAddress" className="form-input" inputMode="email" autoCapitalize="off" value={r.lightning} onChange={e => set({ lightning: e.target.value, noSupport: false })} />
        {payProblem && <p className="start-error">{payProblem}</p>}
      </div>
    </>
  );
}
export const supportProblem = (r: Release): boolean => !!((r.supportUrl.trim() && problemOf(r, 'support', 'supportUrl')) || (r.lightning.trim() && problemOf(r, 'support', 'lightningAddress')));

export function EditorButton({ r }: { r: Release }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setFailed(!openInEditor(r))}>Open in the full editor</button>
      {failed && <p className="start-error" role="alert">This browser could not store your {word(r)} for the editor.</p>}
    </>
  );
}

/** The last two pages of both try-outs: choose the place, then put the folder online. */
function OwnWebsite({ r, set, view, go, onBack }: { r: Release; set: (change: Partial<Release>) => void; view: 'place' | 'online'; go: (view: 'place' | 'online') => void; onBack: () => void }) {
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState<'' | 'busy' | 'done' | 'failed'>('');
  const [checked, setChecked] = useState<'' | 'busy' | 'done'>('');
  const [told, setTold] = useState(false);
  const problem = r.place.trim() ? problemOf(r, 'check', 'folderUrl') : 'Type the address of your website, or use the example.';
  const folder = folderUrl(r);
  const size = r.songs.reduce((sum, song) => sum + song.file.size, r.cover?.file.size ?? 0) / 1e6;

  const download = async () => {
    setSaving('busy');
    try {
      const { blob, name } = await makeBundle(r);
      downloadBlob(blob, name);
      setSaving('done');
    } catch {
      setSaving('failed');
    }
  };
  const next = () => {
    setTried(true);
    if (problem) document.getElementById('start-folderUrl')?.focus();
    else go('online');
  };

  if (view === 'place') {
    return (
      <>
        <p className="start-lead">Your music stays on your own website, or in storage that you have already. Tell MSP where, and MSP writes every address for you.</p>
        <div className="start-field">
          <label className="start-label" htmlFor="start-folderUrl">Where will you put the folder “{folderName(r)}”?<RequiredMark /></label>
          <input id="start-folderUrl" className="form-input" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="https://yourwebsite.com/music" value={r.place}
            aria-invalid={tried && !!problem} onChange={e => set({ place: e.target.value })} />
          {(tried || r.place.trim().length > 8) && problem && <p className="start-error">{problem}</p>}
          <p><button type="button" className="start-link" onClick={() => set({ place: 'https://yourwebsite.com/music' })}>Use an example address for this try-out</button></p>
        </div>
        {!problem && (
          <div className="start-card ws-addresses">
            <h2>You type one address. MSP makes {r.songs.length + 3}.</h2>
            <ul>
              {r.songs.map((song, i) => <li key={song.id}><span>{song.title}</span><code>{folder}/{songFileName(r, i)}</code></li>)}
              <li><span>Cover</span><code>{folder}/{coverFileName(r)}</code></li>
            </ul>
            <p className="start-hint">And two small files that the music apps read. The new names have no spaces, so each address works.</p>
          </div>
        )}
        <p className="ws-other">No website? <button type="button" className="start-link" onClick={() => set({ home: 'cloudflare' })}>Set up my own storage with Cloudflare</button></p>
        <div className="start-nav">
          <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
          <EditorButton r={r} />
          <button type="button" className="btn btn-primary" onClick={next}>Next</button>
        </div>
      </>
    );
  }

  const rows = [...r.songs.map((song, i) => ({ name: songFileName(r, i), what: song.title })), { name: coverFileName(r), what: 'Cover' }, { name: 'Two files for the apps', what: '' }];
  return (
    <>
      <ol className="ws-do">
        <li>
          <h2>Download your folder</h2>
          <p>It holds {plural(r.songs.length, 'song')}, the cover and the files for the apps. About {size < 1 ? 'one' : Math.round(size)} MB.</p>
          <button type="button" className="btn btn-primary" disabled={saving === 'busy'} onClick={() => void download()}>{saving === 'busy' ? 'Making your folder…' : `Download ${folderName(r)}.zip`}</button>
          {saving === 'done' && <p className="start-ok" role="status">Your folder is in your downloads. This file is real: open it and look.</p>}
          {saving === 'failed' && <p className="start-error" role="alert">MSP could not make the folder. Try it on a computer.</p>}
        </li>
        <li>
          <h2>Open the ZIP, and upload the folder to your website</h2>
          <p>Its address must be <code>{folder}</code></p>
        </li>
        <li>
          <h2>Let MSP check it</h2>
          <p>The real version reads each file at its address and says what is wrong. Here it only shows the result.</p>
          <button type="button" className="btn btn-secondary" disabled={checked === 'busy'} onClick={() => { setChecked('busy'); window.setTimeout(() => setChecked('done'), 900); }}>{checked === 'busy' ? 'Checking…' : 'Check my files (pretend)'}</button>
          {checked === 'done' && <ul className="ws-checks" role="status">{rows.map(row => <li key={row.name}><span aria-hidden="true">✓</span> {row.what ? `${row.what}: ` : ''}{row.name}</li>)}</ul>}
        </li>
        <li>
          <h2>Tell the music apps</h2>
          <p>One press. Then your {word(r)} is in StableKraft, Fountain, V4V Music and other apps.</p>
          <button type="button" className="btn btn-primary" disabled={checked !== 'done'} onClick={() => setTold(true)}>Tell the music apps (pretend)</button>
          {told && <p className="start-ok" role="status">This is the end of the try-out. In the real version, “{releaseName(r)}” is now on its way to the apps. Here, nothing was sent.</p>}
        </li>
      </ol>
      <div className="start-nav">
        <button type="button" className="btn btn-secondary" onClick={() => go('place')}>Back</button>
        <EditorButton r={r} />
      </div>
    </>
  );
}

/** The last two steps: where the music will be, and putting it there. */
export function Finish(props: { r: Release; set: (change: Partial<Release>) => void; view: 'place' | 'online'; go: (view: 'place' | 'online') => void; onBack: () => void }) {
  return props.r.home === 'own' ? <OwnWebsite {...props} /> : <Cloudflare {...props} />;
}

export type View = 'songs' | 'place' | 'online';
/** The page is in the address, so that Back of the browser works. A page needs its songs first. */
export function useView(ready: boolean): [View, (view: View) => void] {
  const read = useCallback((): View => (window.location.hash === '#place' ? 'place' : window.location.hash === '#online' ? 'online' : 'songs'), []);
  const [view, setView] = useState<View>(read);
  useEffect(() => {
    const change = () => { setView(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, [read]);
  const shown = ready ? view : 'songs';
  return [shown, next => { window.location.hash = next; }];
}

export function Steps({ names, now }: { names: string[]; now: number }) {
  return (
    <ol className="start-steps ws-steps" aria-label="Steps">
      {names.map((name, i) => <li key={name} className={i < now ? 'start-step-done' : i === now ? 'start-step-now' : undefined} aria-current={i === now ? 'step' : undefined}><span>{i + 1}. {name}</span></li>)}
    </ol>
  );
}
