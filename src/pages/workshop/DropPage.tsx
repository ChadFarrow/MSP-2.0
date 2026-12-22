import { useState, type DragEvent } from 'react';
import { RequiredMark } from '../start/fields';
import { droppedFiles, isSingle, plural, releaseName, sampleCover, sampleFiles, word } from './model';
import { AlbumView, CoverNote, DemoBar, FileButton, Finish, MUSIC, PICTURES, SongList, Steps, SupportFields, supportProblem, useRelease, useView } from './parts';

/** Way 1: drop the songs, and MSP fills in the rest. */
export function DropPage() {
  const { r, set, add, busy, notes } = useRelease();
  const [view, go] = useView(r.songs.length > 0);
  const [over, setOver] = useState(false);
  const [tried, setTried] = useState(false);

  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); void add(droppedFiles(event.dataTransfer)); }
  };
  const missing = [
    !r.artist.trim() && 'artist', r.songs.length > 1 && !r.title.trim() && 'title', !r.cover && 'cover',
    ...r.songs.map(song => !song.title.trim() && `song-${song.id}`), supportProblem(r) && 'supportUrl'
  ].filter((one): one is string => !!one);
  const next = () => {
    setTried(true);
    if (missing.length > 0) {
      const field = document.getElementById(`start-${missing[0]}`);
      (field?.closest('details') as HTMLDetailsElement | null)?.setAttribute('open', '');
      field?.focus();
      field?.scrollIntoView({ block: 'center' });
    } else go('place');
  };
  const message = <div role="status">{busy && <p className="ws-busy">Reading your files…</p>}{notes.map(note => <p key={note} className="start-note">{note}</p>)}</div>;

  if (r.songs.length === 0) {
    return (
      <div className="start-page" {...drop}>
        <DemoBar />
        <main className="ws-main ws-narrow">
          <h1>Put your music in music apps</h1>
          <p className="start-lead">Start with the songs on your computer. MSP reads the titles, the order and the cover from the files, so you type very little.</p>
          <div className={`ws-drop${over ? ' ws-over' : ''}`}>
            <p className="ws-drop-big">Drop your songs and your cover here</p>
            <p>A whole folder works too.</p>
            <FileButton label="Choose files" primary multiple accept={`${MUSIC},${PICTURES}`} onFiles={files => void add(files)} />
            <p className="start-hint">In this try-out they stay on your computer.</p>
          </div>
          {message}
          <p className="ws-or">No songs at hand? <button type="button" className="start-link" disabled={busy} onClick={() => void add(sampleFiles())}>Try it with three sample songs</button></p>
          <ol className="ws-three">
            <li><strong>Drop your songs.</strong> You see your album at once.</li>
            <li><strong>Connect your own storage.</strong> MSP sets it up with you, one time only.</li>
            <li><strong>Press one button.</strong> MSP puts the songs there and tells the apps.</li>
          </ol>
          <p className="start-hint">MSP does not keep your music. You host it yourself, and you can move it at any time.</p>
        </main>
      </div>
    );
  }

  return (
    <div className="start-page" {...drop}>
      <DemoBar />
      <main className="ws-main">
        <Steps names={['Your songs', 'Your storage', 'Put it online']} now={view === 'songs' ? 0 : view === 'place' ? 1 : 2} />
        <div className="ws-two">
          <section className={over ? 'ws-over' : undefined}>
            <h1>{view === 'songs' ? 'Is this right?' : view === 'place' ? r.home === 'own' ? 'Where will your music be?' : 'Connect your storage' : 'Put it online'}</h1>
            {view === 'songs' ? (
              <>
                <p>MSP filled this in from your files. Correct what is wrong.</p>
                {message}
                <div className="ws-pair">
                  <div className="start-field">
                    <label className="start-label" htmlFor="start-artist">Artist name<RequiredMark /></label>
                    <input id="start-artist" className="form-input" value={r.artist} aria-invalid={tried && !r.artist.trim()} onChange={e => set({ artist: e.target.value })} />
                    {tried && !r.artist.trim() && <p className="start-error">Type your artist name.</p>}
                  </div>
                  {r.songs.length > 1 && (
                    <div className="start-field">
                      <label className="start-label" htmlFor="start-title">Album title<RequiredMark /></label>
                      <input id="start-title" className="form-input" value={r.title} aria-invalid={tried && !r.title.trim()} onChange={e => set({ title: e.target.value })} />
                      {tried && !r.title.trim() && <p className="start-error">Type the title of the album.</p>}
                    </div>
                  )}
                </div>
                <div className="start-field">
                  <span className="start-label">Cover<RequiredMark /></span>
                  <div className="ws-row" id="start-cover" tabIndex={-1}>
                    {r.cover && <img className="ws-thumb" src={r.cover.url} alt="Your cover" />}
                    <FileButton label={r.cover ? 'Choose another picture' : 'Choose a picture'} accept={PICTURES} onFiles={files => void add(files)} />
                    {(!r.cover || r.cover.fromSong) && <button type="button" className="start-link" onClick={() => void add(sampleCover().then(file => [file]))}>Use the sample cover</button>}
                  </div>
                  {tried && !r.cover && <p className="start-error">Choose a cover. A square JPG or PNG, 1400 to 3000 pixels wide.</p>}
                  <CoverNote cover={r.cover} />
                </div>
                <div className="start-field">
                  <span className="start-label">{plural(r.songs.length, 'song')}<RequiredMark /></span>
                  <SongList r={r} set={set} tried={tried} />
                  <div className="ws-row"><FileButton label="Add songs" multiple accept={MUSIC} onFiles={files => void add(files)} /><span className="start-hint">Or drop them anywhere on this page.</span></div>
                </div>
                <div className="start-field">
                  <label className="start-label" htmlFor="start-about">A few words about the {word(r)} <span className="start-optional">(optional)</span></label>
                  <textarea id="start-about" className="form-textarea" rows={2} value={r.about} placeholder={`${releaseName(r) || 'Your title'} by ${r.artist.trim() || 'your name'}`} onChange={e => set({ about: e.target.value })} />
                </div>
                <details className="start-details" open={!!(r.supportUrl || r.lightning) || undefined}>
                  <summary>Let listeners support you (optional)</summary>
                  <SupportFields r={r} set={set} />
                </details>
                {tried && missing.length > 0 && <p className="start-error" role="alert">{missing.length === 1 ? 'One thing is' : `${missing.length} things are`} missing or wrong.</p>}
                <div className="start-nav">
                  <EditorLater />
                  <button type="button" className="btn btn-primary" onClick={next}>Next: your storage</button>
                </div>
              </>
            ) : <Finish r={r} set={set} view={view} go={go} onBack={() => go('songs')} />}
          </section>
          <aside aria-label="Preview">
            <p className="ws-caption">So your {isSingle(r) ? 'song' : 'album'} can look in a music app</p>
            <AlbumView r={r} />
          </aside>
        </div>
      </main>
    </div>
  );
}

const EditorLater = () => <span className="start-hint">On the next page you can also open it in the full editor.</span>;
