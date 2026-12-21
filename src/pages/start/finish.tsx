import { useMemo, useState, type ReactNode } from 'react';
import { LANGUAGES } from '../../types/feed';
import { checkFile, tellApps, type FileCheck, type StartFile } from '../../utils/startFeedCheck';
import { artistShare, buildStartFeeds, startFeedUrls, startFileNames, startNotes, type StartDraft, type StartStep } from '../../utils/startFeeds';
import { albumStorage, feedTypeStorage, pendingHostedStorage, publisherStorage, welcomeStorage } from '../../utils/storage';
import { downloadXml } from '../../utils/xmlGenerator';
import { TextField, type StepProps } from './fields';

const FILES: readonly StartFile[] = ['song', 'artist'];
const FILE_LABEL: Record<StartFile, string> = { song: 'Your song', artist: 'Your artist page' };

function Answer({ label, step, children }: { label: string; step: StartStep; children: ReactNode }) {
  return (
    <div className="start-answer">
      <dt>{label}</dt>
      <dd>{children}</dd>
      <dd className="start-answer-edit"><a href={`#${step}`} aria-label={`Edit: ${label}`}>Edit</a></dd>
    </div>
  );
}

export function CheckStep({ draft, update, errors, attempt }: StepProps) {
  const names = startFileNames(draft);
  const urls = startFeedUrls(draft);
  const notes = useMemo(() => startNotes(draft), [draft]);
  const none = <span className="start-none">None</span>;
  const download = (which: StartFile) => {
    if (!attempt()) return;
    const feeds = buildStartFeeds(draft);
    downloadXml(which === 'song' ? feeds.songXml : feeds.artistXml, names[which]);
  };
  return (
    <>
      <div className="start-song">
        <img src={draft.coverUrl} alt="The cover of your song" className="start-picture" referrerPolicy="no-referrer" />
        <div>
          <h2>{draft.songTitle}</h2>
          <p>{draft.artistName}</p>
          <audio controls preload="none" src={draft.mp3Url} aria-label="Your song" />
        </div>
      </div>
      <dl className="start-answers">
        <Answer label="About you" step="you">{draft.artistText.trim() || none}</Answer>
        <Answer label="Website" step="you">{draft.website || none}</Answer>
        <Answer label="About the song" step="song">{draft.songText}</Answer>
        <Answer label="Explicit words" step="song">{draft.explicit ? 'Yes' : 'No'}</Answer>
        <Answer label="Support link" step="support">{draft.supportUrl || none}</Answer>
        <Answer label="Lightning payments" step="support">
          {draft.lightningAddress.trim()
            ? [
              `You ${artistShare(draft)}%`,
              ...draft.sharers.filter(sharer => sharer.name.trim()).map(sharer => `${sharer.name.trim()} ${sharer.percent.trim()}%`),
              'MSP 2.0 1%', 'Podcast Index 1%'
            ].join(', ')
            : none}
        </Answer>
      </dl>
      <div className="start-field">
        <label htmlFor="start-language" className="start-label">Language of the song and the texts</label>
        <select id="start-language" className="form-select" value={draft.language} onChange={e => update({ language: e.target.value })}>
          {LANGUAGES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {notes.map(note => <p key={note} className="start-note">{note}</p>)}

      <h2>Where will the two files be?</h2>
      <p>You get two small files: one for the song, and one for your artist page, which lists your music. Both go online, in the same place if you can.</p>
      <fieldset className="start-choice" aria-describedby={errors.place && 'start-place-error'}>
        <legend className="start-sr">Do you know the folder of the two files?</legend>
        <label className="start-check">
          <input id="start-place" type="radio" name="place" checked={draft.place === 'folder'} onChange={() => update({ place: 'folder' })} />
          I know the folder on my website
        </label>
        {draft.place === 'folder' && (
          <div className="start-inset">
            <TextField name="folderUrl" label="Address of the folder" kind="url" value={draft.folderUrl} error={errors.folderUrl}
              placeholder="https://yourwebsite.com/music" onChange={folderUrl => update({ folderUrl })} />
            {urls.song && <p className="start-hint">Your files will be <code>{urls.song}</code> and <code>{urls.artist}</code></p>}
          </div>
        )}
        <label className="start-check">
          <input type="radio" name="place" checked={draft.place === 'later'} onChange={() => update({ place: 'later' })} />
          I only get the addresses after the upload
        </label>
        {errors.place && <p id="start-place-error" className="start-error">{errors.place}</p>}
      </fieldset>

      <h2>Download both files</h2>
      <div className="start-downloads">
        {FILES.map(which => (
          <button key={which} type="button" className="btn btn-primary" onClick={() => download(which)}>
            {FILE_LABEL[which]}: {names[which]}
          </button>
        ))}
      </div>
      <p className="start-hint">If you change an answer after this, download both files again.</p>
    </>
  );
}

type Checks = Partial<Record<StartFile, FileCheck>>;

/** Put both feeds in the editor's drafts and open it. False when the browser cannot store them. */
function openInEditor(draft: StartDraft): boolean {
  const { album, publisher } = buildStartFeeds(draft);
  const urls = startFeedUrls(draft);
  if (!albumStorage.save(album) || !publisherStorage.save({ ...publisher, sourceUrl: urls.artist || undefined }) || !feedTypeStorage.save('album')) return false;
  // Credentials of another feed that was imported before must not save over it.
  pendingHostedStorage.clear();
  welcomeStorage.markSeen();
  window.location.assign('/');
  return true;
}

/** The name of the work that the editor holds in this browser, or '' when it holds none. */
function workInEditor(): string {
  const album = albumStorage.load();
  const publisher = publisherStorage.load();
  const started = album?.title?.trim() || (album?.tracks.some(track => track.title?.trim() || track.enclosureUrl?.trim()) ? 'an album with no title' : '');
  return started || publisher?.title?.trim() || (publisher?.remoteItems?.length ? 'a publisher feed with no title' : '');
}

function EditorButton({ draft }: { draft: StartDraft }) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    const work = workInEditor();
    if (work && !window.confirm(`The editor holds other work in this browser: ${work}. Your new song takes its place. Did you save that work, or do you not need it?`)) return;
    setFailed(!openInEditor(draft));
  };
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={open}>Open in the editor</button>
      {failed && <p className="start-error" role="alert">This browser could not store the feed for the editor. Import your song file there.</p>}
    </>
  );
}

function Address({ url }: { url: string }) {
  return <a href={url} target="_blank" rel="noopener noreferrer" className="start-address">{url}</a>;
}

export function OnlineStep({ draft, update, errors, attempt }: StepProps) {
  const names = startFileNames(draft);
  const urls = startFeedUrls(draft);
  // Results count for these files at these addresses only.
  const subject = [draft.changedAt, urls.song, urls.artist].join(' ');
  const [found, setFound] = useState<{ subject: string; checks: Checks }>({ subject: '', checks: {} });
  const [busy, setBusy] = useState<'check' | 'tell' | null>(null);
  const [answer, setAnswer] = useState<{ subject: string; refused: boolean; message: string } | null>(null);
  const checks = found.subject === subject ? found.checks : {};
  const said = answer?.subject === subject ? answer : null;
  const results = FILES.map(which => checks[which]?.state);
  const canTell = results.every(state => state === 'ok' || state === 'unread');
  const unsure = results.includes('unread');

  const check = async () => {
    if (!attempt()) return;
    setBusy('check');
    setAnswer(null);
    const [song, artist] = await Promise.all(FILES.map(which => checkFile(urls[which], which, draft)));
    setFound({ subject, checks: { song, artist } });
    setBusy(null);
  };

  const tell = async () => {
    setBusy('tell');
    setAnswer(null);
    for (const which of FILES) {
      if (draft.told[which] !== 'no') continue;
      const force = checks[which]?.state === 'unread' || !!said?.refused;
      const result = await tellApps(urls[which], which, draft, force);
      if (result.state !== 'told') {
        setAnswer({ subject, refused: result.state === 'refused', message: result.message });
        break;
      }
      // An answer that changed meanwhile made another file, and the apps do not know that one.
      update(now => (now.changedAt === draft.changedAt ? { told: { ...now.told, [which]: force ? 'unsure' : 'yes' } } : {}));
    }
    setBusy(null);
  };

  if (FILES.every(which => draft.told[which] !== 'no')) {
    const sure = FILES.every(which => draft.told[which] === 'yes');
    return (
      <>
        <p className="start-lead">
          {sure
            ? 'MSP told the music apps about your song. It can take some time before you see it there.'
            : 'MSP told the music apps, but could not read your files first. If the apps cannot read them too, your song does not show up.'}
        </p>
        <h2>Keep these two addresses</h2>
        <dl className="start-answers">
          {FILES.map(which => <div key={which} className="start-answer"><dt>{FILE_LABEL[which]}</dt><dd><Address url={urls[which]} /></dd></div>)}
        </dl>
        <p>Leave both files online, and do not rename them. You need your artist page again for your next release.</p>
        <h2>Do you want to add more?</h2>
        <p>Lyrics, credits and more are in the editor. After a change there, download the file and upload it over the old one.</p>
        <EditorButton draft={draft} />
      </>
    );
  }

  return (
    <>
      <ol className="start-todo">
        <li>
          Upload <code>{names.song}</code> and <code>{names.artist}</code>
          {draft.place === 'folder' ? <> to <code>{draft.folderUrl}</code>. Do not change their names.</> : ' to your website.'}
        </li>
        {draft.place === 'later' && <li>Copy the address of each file, and paste it here.</li>}
        <li>Check the files.</li>
      </ol>
      {FILES.map(which => {
        const result = checks[which];
        const field = which === 'song' ? 'songFeedUrl' : 'artistFeedUrl';
        return (
          <section key={which} className="start-file">
            {draft.place === 'later'
              ? <TextField name={field} label={`Address of ${names[which]}`} kind="url" value={draft[field]} error={errors[field]} onChange={url => update({ [field]: url })} />
              : <><h2>{FILE_LABEL[which]}</h2><Address url={urls[which]} /></>}
            <div aria-live="polite">
              {result?.state === 'ok' && <p className="start-ok">✓ The right file is online.</p>}
              {result && result.state !== 'ok' && <p className={result.state === 'wrong' ? 'start-error' : 'start-note'}>{result.message}</p>}
            </div>
          </section>
        );
      })}
      {draft.place === 'folder' && <p className="start-hint">Not the right addresses? <a href="#check">Go back one page</a> and change the folder.</p>}
      <div className="start-downloads">
        <button type="button" className={`btn ${canTell ? 'btn-secondary' : 'btn-primary'}`} disabled={busy !== null} onClick={() => void check()}>
          {busy === 'check' ? 'Reading both files…' : 'Check my files'}
        </button>
        {canTell && (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void tell()}>
            {busy === 'tell' ? 'Telling the music apps…' : unsure || said?.refused ? 'Tell the music apps anyway' : 'Tell the music apps'}
          </button>
        )}
      </div>
      {!canTell && <p className="start-hint">When both files are right, you can tell the music apps about your song.</p>}
      {said && <p className="start-error" role="alert">{said.message}</p>}
    </>
  );
}
