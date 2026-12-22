import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { droppedFiles, PICTURE_TYPES, readFiles, SONG_TYPES, withFound, type FoundFiles } from '../utils/dropFiles';
import { emptyRelease, fromDraft, isTaken, missingFields, releaseName, siteProblem, supportProblems, takeDraft, type DropRelease } from '../utils/dropRelease';
import { makeZip, MAX_ZIP_BYTES } from '../utils/dropZip';
import { createStartDraft, releaseTitle, type StartDraft } from '../utils/startFeeds';
import { dropDraftStorage } from '../utils/storage';
import { AlbumView } from './drop/AlbumView';
import { FileButton } from './drop/FileButton';
import { OnlineStep } from './drop/OnlineStep';
import { PlaceStep } from './drop/PlaceStep';
import { SongsStep } from './drop/SongsStep';
import { OnlineStep as DonePage } from './start/finish';
import './start.css';
import './drop/drop.css';

// The 192px logo in public/, never assets/msp-logo.png (1.8 MB, see CLAUDE.md).
const mspLogo = '/msp-logo-192.png';

const VIEWS = ['songs', 'place', 'online'] as const;
type View = (typeof VIEWS)[number];
const NAMES: Record<View, string> = { songs: 'Your songs', place: 'Your website', online: 'Put it online' };
const TITLES: Record<View, string> = { songs: 'Is this right?', place: 'Where will your music be?', online: 'Put it online' };
const hashView = (): View => VIEWS.find(view => view === window.location.hash.slice(1)) ?? 'songs';

const MESSAGES: Record<string, string> = {
  artist: 'Type your artist name.',
  title: 'Type the title of the album.',
  cover: 'Choose a cover: a square JPG or PNG, 1400 to 3000 pixels wide.'
};

function saveBlob(blob: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/**
 * "Add your songs" (/add): the first release from the files on the artist's computer. MSP reads the
 * titles, the order and the cover from the files, and gives back one folder to upload. No file
 * leaves the browser. Hidden for now: nothing links here.
 */
export function DropPage() {
  /** GUIDs, dates and file names. After a download also the answers, which stay in the browser. */
  const [base, setBase] = useState<StartDraft>(() => dropDraftStorage.load() ?? createStartDraft(navigator.language));
  const [r, setR] = useState<DropRelease>(() => emptyRelease(base));
  /** The release as it was in the last download of this visit. Any change makes it another one. */
  const [taken, setTaken] = useState<DropRelease | null>(null);
  const [reading, setReading] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const [asked, setAsked] = useState<View>(hashView);
  const [tried, setTried] = useState<View | null>(null);
  const [over, setOver] = useState(false);
  const [kept, setKept] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const latest = useRef({ r, base });
  useEffect(() => { latest.current = { r, base }; }, [r, base]);

  const hasFiles = r.songs.length > 0;
  const support = supportProblems(r, base);
  const missing = [...missingFields(r), ...Object.keys(support)];
  const wrongSite = siteProblem(r.site, base);
  // The page in the address, but never one past a page that still needs something.
  const furthest: View = !hasFiles ? (isTaken(base) ? 'online' : 'songs') : missing.length > 0 ? 'songs' : wrongSite ? 'place' : 'online';
  const view: View = !hasFiles ? (asked === 'online' ? furthest : 'songs') : VIEWS[Math.min(VIEWS.indexOf(asked), VIEWS.indexOf(furthest))];
  const draft = hasFiles && furthest === 'online' ? takeDraft(r, base) : base;
  const told = view === 'online' && base.told.release !== 'no' && base.told.artist !== 'no' && (!hasFiles || taken === r);

  const set = useCallback((change: Partial<DropRelease>) => setR(now => ({ ...now, ...change })), []);
  const store = useCallback((next: StartDraft) => { setBase(next); setKept(dropDraftStorage.save(next)); }, []);

  const take = (found: FoundFiles) => {
    const now = latest.current;
    if (now.r.songs.length === 0 && isTaken(now.base) && found.songs.length > 0) {
      const same = fromDraft(found.songs, found.cover ?? now.r.cover, now.base);
      if (same) {
        setR(same);
        return;
      }
      if (!window.confirm(`These are other songs than in “${releaseTitle(now.base)}”. Start a new release? It gets a new artist page. For a second release of the same artist, use the full editor, so that both are on one artist page.`)) return;
      dropDraftStorage.clear();
      const fresh = createStartDraft(navigator.language);
      setBase(fresh);
      setR(withFound({ ...emptyRelease(fresh), cover: now.r.cover }, found));
      return;
    }
    setR(before => withFound(before, found));
  };
  const add = async (files: File[] | Promise<File[]>) => {
    setReading(n => n + 1);
    setNotes([]);
    try {
      const found = await readFiles(await files, latest.current.r.songs);
      take(found);
      setNotes(found.notes.length > 0 || found.songs.length > 0 || found.cover ? found.notes : ['MSP found no song and no picture there.']);
    } catch {
      setNotes(['MSP could not read these files. Choose them again.']);
    }
    setReading(n => n - 1);
  };

  const download = async () => {
    if (r.songs.reduce((sum, song) => sum + song.file.size, r.cover?.file.size ?? 0) > MAX_ZIP_BYTES) throw new Error('too big for one ZIP');
    const next = takeDraft(r, base);
    const { blob, name } = await makeZip(r, next);
    saveBlob(blob, name);
    store(next);
    setTaken(r);
  };

  useEffect(() => {
    const onHash = () => setAsked(hashView());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // The songs are only in the memory of this page. After a download nothing is lost.
  const unsaved = hasFiles && taken !== r;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [unsaved]);

  const start = !hasFiles && view === 'songs';
  const title = start ? 'Put your music in music apps' : told ? (base.told.release === 'yes' && base.told.artist === 'yes' ? 'Done' : 'Sent, but not certain') : TITLES[view];
  const shown = useRef(title);
  useEffect(() => {
    document.title = `${title} - MSP 2.0`;
    if (shown.current === title) return;
    shown.current = title;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [title]);

  const next = (event: FormEvent) => {
    event.preventDefault();
    const field = view === 'songs' ? missing[0] : view === 'place' && wrongSite ? 'site' : undefined;
    if (field) {
      setTried(view);
      // After the render, and also for a field in a part that is folded.
      window.requestAnimationFrame(() => {
        const element = document.getElementById(`start-${field}`);
        const details = element?.closest('details');
        if (details) details.open = true;
        element?.focus();
      });
    } else if (view !== 'online') window.location.hash = VIEWS[VIEWS.indexOf(view) + 1];
  };

  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); void add(droppedFiles(event.dataTransfer)); }
  };
  const errors: Record<string, string> = tried !== 'songs' ? {}
    : { ...Object.fromEntries(missingFields(r).map(field => [field, MESSAGES[field] ?? 'Type the title of the song.'])), ...support };
  const message = (
    <div role="status">
      {reading > 0 && <p className="drop-busy">Reading your files…</p>}
      {notes.map(note => <p key={note} className="start-note">{note}</p>)}
    </div>
  );

  return (
    <div className="start-page" {...drop}>
      <p className="drop-preview"><strong>Preview.</strong> The songs stay on your computer, and the music apps are never told. The ZIP file is real.</p>
      <header className="start-header">
        <img src={mspLogo} alt="" width={40} height={40} />
        <span className="start-brand">Add your songs</span>
        <a href="/">Go to the full editor</a>
      </header>
      {start ? (
        <main className="start-main">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <p className="start-lead">Start with the songs on your computer. MSP reads the titles, the order and the cover from the files, so you type very little.</p>
          {isTaken(base) && (
            <section className="start-card drop-saved">
              <h2>{releaseTitle(base)} by {base.artistName}</h2>
              {base.told.release === 'no' ? (
                <>
                  <p>You downloaded this folder. Is it on your website now?</p>
                  <a className="btn btn-primary" href="#online">Check it and tell the apps</a>
                </>
              ) : <p>The apps know this {base.kind}. <a href="#online">See its addresses</a></p>}
              <p className="start-hint">Do you want to change it? Add its songs again. MSP knows them.</p>
            </section>
          )}
          <div className={`drop-zone${over ? ' drop-over' : ''}`}>
            <p className="drop-big">Drag your songs and your cover here</p>
            <p>A whole folder works too.</p>
            <FileButton label="Choose files" primary multiple accept={`${SONG_TYPES},${PICTURE_TYPES}`} onFiles={files => void add(files)} />
            <p className="start-hint">MP3, M4A, FLAC, OGG or Opus, 100 MB each at most. No WAV files: they are too big.</p>
          </div>
          {message}
          <ol className="drop-three">
            <li><strong>Add your songs.</strong> You see your album at once.</li>
            <li><strong>Upload one folder</strong> to your own website. MSP makes it for you.</li>
            <li><strong>Press one button.</strong> MSP tells the music apps.</li>
          </ol>
          <p className="start-hint">Your songs stay on your computer until you upload them yourself. MSP does not keep your music, and you need no account.</p>
        </main>
      ) : (
        <main className={`drop-main${hasFiles ? '' : ' drop-narrow'}`}>
          <ol className="start-steps drop-steps" aria-label="Steps">
            {VIEWS.map((name, i) => {
              const now = VIEWS.indexOf(view);
              return <li key={name} className={i < now ? 'start-step-done' : i === now ? 'start-step-now' : undefined} aria-current={i === now ? 'step' : undefined}><span>{i + 1}. {NAMES[name]}</span></li>;
            })}
          </ol>
          <div className={hasFiles ? 'drop-two' : undefined}>
            <form className={over ? 'drop-over' : undefined} onSubmit={next} noValidate>
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {!kept && <p className="start-note" role="alert">This browser does not keep your answers. Leave this page open until the apps know your music.</p>}
              {view === 'songs' && message}
              {view === 'songs' && <SongsStep r={r} set={set} errors={errors} add={files => void add(files)} />}
              {view === 'place' && <PlaceStep r={r} set={set} draft={draft} wrong={!!wrongSite} error={wrongSite && (tried === 'place' || r.site.trim().length > 12) ? wrongSite : undefined} />}
              {view === 'online' && !told && (
                <OnlineStep draft={draft} taken={hasFiles ? taken === r : true} download={hasFiles ? download : null} setTold={(about, answer) => { if (about.changedAt === latest.current.base.changedAt) store({ ...latest.current.base, told: answer }); }} />
              )}
              {told && <DonePage draft={base} errors={{}} attempt={() => true} update={change => store({ ...latest.current.base, ...(typeof change === 'function' ? change(latest.current.base) : change) })} />}
              {tried === view && view === 'songs' && missing.length > 0 && <p className="start-error" role="alert">{missing.length === 1 ? 'One thing is' : `${missing.length} things are`} missing or wrong.</p>}
              <div className="start-nav">
                {view !== 'songs' && <a className="btn btn-secondary" href={view === 'online' && hasFiles ? '#place' : '#songs'}>Back</a>}
                {view !== 'online' && <button type="submit" className="btn btn-primary">Next</button>}
              </div>
            </form>
            {hasFiles && (
              <aside aria-label="Preview">
                <p className="drop-caption">So “{releaseName(r) || 'your music'}” can look in a music app</p>
                <AlbumView r={r} />
              </aside>
            )}
          </div>
        </main>
      )}
    </div>
  );
}
