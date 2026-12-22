import { useEffect, useRef, useState, type DragEvent } from 'react';
import { droppedFiles, releaseName, SAMPLE, sampleCover, sampleFiles, word, type Release } from './model';
import {
  AlbumView, CoverNote, DemoBar, FileButton, Finish, MUSIC, PART_NAMES, PICTURES, sampleParts, SongList, Steps, SupportFields, supportProblem, useRelease, useView, type Part
} from './parts';

const ORDER: Part[] = ['songs', 'artist', 'title', 'cover', 'about', 'support'];

/** What still stops the next page: a sample part, a song without a title, or a wrong support address. */
const openParts = (r: Release): Part[] => {
  const open = new Set(sampleParts(r));
  if (r.songs.some(song => !song.title.trim())) open.add('songs');
  if (supportProblem(r)) open.add('support');
  return ORDER.filter(part => open.has(part));
};

/** Way 2: a finished sample album. Click a part and make it yours. */
export function SamplePage() {
  const { r, set, add, busy, notes } = useRelease();
  const open = openParts(r);
  const [view, go] = useView(open.length === 0);
  const [part, setPart] = useState<Part | null>(null);
  const [tried, setTried] = useState(false);
  const [filled, setFilled] = useState('');
  const panel = useRef<HTMLHeadingElement>(null);
  const lastPart = useRef<Part | null>(null);

  useEffect(() => {
    if (part && part !== lastPart.current) panel.current?.focus({ preventScroll: true });
    lastPart.current = part;
  }, [part]);

  const pick = (next: Part | null) => {
    if (next === null && part) document.getElementById(`ws-part-${part}`)?.focus();
    setPart(next);
    setTried(false);
  };
  const after = open.find(one => one !== part && ORDER.indexOf(one) > ORDER.indexOf(part ?? 'songs')) ?? open.find(one => one !== part);
  const addFiles = async (files: File[] | Promise<File[]>) => {
    const before = sampleParts(r);
    const found = await add(files);
    if (!found) return;
    const got = [found.artist && before.includes('artist') && 'the artist name', found.title && before.includes('title') && 'the title', found.cover && before.includes('cover') && 'the cover']
      .filter(one => typeof one === 'string');
    setFilled(found.songs.length > 0 && got.length > 0 ? `MSP also found ${got.join(' and ')} in your files.` : '');
  };
  const drop = {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => { event.preventDefault(); setPart('songs'); void addFiles(droppedFiles(event.dataTransfer)); }
  };
  const status = <div role="status">{busy && <p className="ws-busy">Reading your files…</p>}{filled && <p className="start-ok">{filled}</p>}{notes.map(note => <p key={note} className="start-note">{note}</p>)}</div>;
  const done = part ? !open.includes(part) : false;

  const text = (field: 'artist' | 'title' | 'about', label: string, hint: string) => (
    <div className="start-field">
      <label className="start-label" htmlFor={`start-${field}`}>{label}</label>
      <p className="start-hint">{hint}</p>
      {field === 'about'
        ? <textarea id="start-about" className="form-textarea" rows={4} value={r.about} placeholder={SAMPLE.about} onChange={e => set({ about: e.target.value })} />
        : <input id={`start-${field}`} className="form-input" value={r[field]} placeholder={SAMPLE[field]} onChange={e => set({ [field]: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter' && done) pick(after ?? null); }} />}
    </div>
  );

  if (view !== 'songs') {
    return (
      <div className="start-page">
        <DemoBar />
        <main className="ws-main">
          <Steps names={['Make it yours', 'Your storage', 'Put it online']} now={view === 'place' ? 1 : 2} />
          <div className="ws-two">
            <section>
              <h1>{view === 'place' ? r.home === 'own' ? 'Where will your music be?' : 'Connect your storage' : 'Put it online'}</h1>
              <Finish r={r} set={set} view={view} go={go} onBack={() => go('songs')} />
            </section>
            <aside aria-label="Preview"><p className="ws-caption">Your {word(r)}. No sample part is left.</p><AlbumView r={r} /></aside>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={`start-page${part ? ' ws-sheet-open' : ''}`} {...drop}>
      <DemoBar />
      <main className="ws-main">
        <Steps names={['Make it yours', 'Your storage', 'Put it online']} now={0} />
        <div className="ws-two ws-two-sample">
          <section>
            <h1>{open.length === 6 ? 'This is an album in a music app' : open.length > 0 ? 'Make it yours' : `“${releaseName(r)}” is yours now`}</h1>
            <p className="ws-caption">{open.length === 6 ? 'It is a sample. Play it. Then click a part and put in your own.' : open.length > 0 ? 'The parts with a dashed line are still a sample.' : 'No sample part is left. Play it once more, then go on.'}</p>
            <AlbumView r={r} sample picked={part} onPick={pick} />
          </section>
          <aside className={`ws-panel${part ? ' ws-panel-on' : ''}`} aria-label="Change this part">
            <div className="ws-left">
              <strong>{open.length === 0 ? 'All parts are yours' : `${open.length} of 6 parts to go`}</strong>
              <progress max={6} value={6 - open.length} aria-label="Parts that are yours" />
            </div>
            {part === null ? (
              <>
                <h2>{open.length === 6 ? 'Start with your songs' : open.length > 0 ? 'Go on' : 'Next: say where your music will be'}</h2>
                <p>{open.length === 6 ? 'MSP reads the titles, and often the artist and the cover, from the files. They stay on your computer.' : open.length > 0 ? `Still a sample: ${open.map(one => PART_NAMES[one].toLowerCase()).join(', ')}.` : 'MSP then makes one folder that you put on your website.'}</p>
                <div className="ws-row">
                  {open.length > 0
                    ? <button type="button" className="btn btn-primary" onClick={() => pick(open[0])}>{open.length === 6 ? 'Put in my songs' : `Change: ${PART_NAMES[open[0]]}`}</button>
                    : <button type="button" className="btn btn-primary" onClick={() => go('place')}>Next: your storage</button>}
                </div>
              </>
            ) : (
              <>
                <div className="ws-panel-head"><h2 ref={panel} tabIndex={-1}>{PART_NAMES[part]}</h2><button type="button" className="ws-tool" aria-label="Close" onClick={() => pick(null)}>✕</button></div>
                {part === 'artist' && text('artist', 'Your artist name', 'The name that listeners see. A band name is fine.')}
                {part === 'title' && text('title', r.songs.length === 1 ? 'Title' : 'Title of the album', r.songs.length === 1 ? 'Empty means: the same as your song.' : 'The name of your album or EP.')}
                {part === 'about' && text('about', 'A few words about it', 'One or two sentences. Who plays, or where you recorded it.')}
                {part === 'cover' && (
                  <div className="start-field">
                    <p className="start-hint">A square JPG or PNG, 1400 to 3000 pixels wide.</p>
                    <div className="ws-row">
                      <FileButton label={r.cover ? 'Choose another picture' : 'Choose a picture'} primary={!r.cover} accept={PICTURES} onFiles={files => void addFiles(files)} />
                      {(!r.cover || r.cover.fromSong) && <button type="button" className="start-link" onClick={() => void addFiles(sampleCover().then(file => [file]))}>I have none at hand: use this one</button>}
                    </div>
                    <CoverNote cover={r.cover} />
                  </div>
                )}
                {part === 'songs' && (
                  <>
                    <p className="start-hint">{r.songs.length === 0 ? 'Choose all songs of the album at once. For one song, choose one file.' : 'Correct the titles and the order.'}</p>
                    <SongList r={r} set={set} tried />
                    <div className="ws-row">
                      <FileButton label={r.songs.length === 0 ? 'Choose my songs' : 'Add songs'} primary={r.songs.length === 0} multiple accept={MUSIC} onFiles={files => void addFiles(files)} />
                      {r.songs.length === 0 && <button type="button" className="start-link" disabled={busy} onClick={() => void addFiles(sampleFiles())}>I have none at hand: use these three</button>}
                    </div>
                  </>
                )}
                {part === 'support' && (
                  <>
                    <p>Listeners can thank you with money. Fill in one, both or none.</p>
                    <SupportFields r={r} set={set} />
                    <button type="button" className="start-link" onClick={() => set({ noSupport: true, supportUrl: '', lightning: '' })}>I want no support button now</button>
                    {r.noSupport && <p className="start-ok" role="status">No support button. You can add it later.</p>}
                  </>
                )}
                {status}
                {tried && !done && <p className="start-error" role="alert">This part is not complete yet.</p>}
                <div className="ws-row ws-panel-nav">
                  <button type="button" className="btn btn-primary" onClick={() => (done ? pick(after ?? null) : setTried(true))}>{after ? `Next: ${PART_NAMES[after]}` : 'Done'}</button>
                  {!done && after && <button type="button" className="start-link" onClick={() => pick(after)}>Later</button>}
                </div>
              </>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
