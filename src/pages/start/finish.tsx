import { useMemo, useState, type ReactNode } from 'react';
import { LANGUAGES } from '../../types/feed';
import { secondsToHHMMSS } from '../../utils/audioUtils';
import { checkFile, tellApps, type FileCheck, type StartFile } from '../../utils/startFeedCheck';
import { hasEditorWork } from '../../utils/editorWork';
import { artistShare, buildStartFeeds, startFeedUrls, startFileNames, startNotes, startShares, songSeconds, takenFiles, type StartDraft, type StartStep } from '../../utils/startFeeds';
import { albumStorage, feedTypeStorage, pendingHostedStorage, publisherStorage, welcomeStorage } from '../../utils/storage';
import { normalizeFeedUrl } from '../../utils/urlValidation';
import { downloadXml } from '../../utils/xmlGenerator';
import { RequiredMark, TextField, type StepProps } from './fields';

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
  const none = <span>None</span>;
  const download = (which: StartFile) => {
    if (!attempt()) return;
    const feeds = buildStartFeeds(draft);
    downloadXml(which === 'song' ? feeds.songXml : feeds.artistXml, names[which]);
    update(takenFiles);
  };
  return (
    <>
      <div className="start-song">
        <img src={normalizeFeedUrl(draft.coverUrl)} alt="The cover of your song" className="start-picture" referrerPolicy="no-referrer" />
        <div>
          <h2>{draft.songTitle}</h2>
          <p>{draft.artistName}</p>
          <audio controls preload="metadata" src={normalizeFeedUrl(draft.mp3Url)} aria-label="Your song" />
        </div>
      </div>
      <dl className="start-answers">
        <Answer label="Artist name" step="you">{draft.artistName}</Answer>
        <Answer label="About you" step="you">{draft.artistText.trim() || none}</Answer>
        <Answer label="Artist photo" step="you">{draft.photoUrl || none}</Answer>
        <Answer label="Website" step="you">{draft.website || none}</Answer>
        <Answer label="Title" step="song">{draft.songTitle}</Answer>
        <Answer label="MP3" step="song">{draft.mp3Url}</Answer>
        <Answer label="Length" step="song">{secondsToHHMMSS(songSeconds(draft.duration) ?? 0).replace(/^00:0?/, '')}</Answer>
        <Answer label="Cover" step="song">{draft.coverUrl}</Answer>
        <Answer label="About the song" step="song">{draft.songText}</Answer>
        <Answer label="Explicit words" step="song">{draft.explicit ? 'Yes' : 'No'}</Answer>
        <Answer label="Support link" step="support">{draft.supportUrl || none}</Answer>
        <Answer label="Lightning payments" step="support">
          {draft.lightningAddress.trim()
            ? [
              `You ${artistShare(draft)}%`,
              ...startShares(draft).map(({ name, percent }) => `${name} ${percent}%`),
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

      <h2>Where will the two files be?<RequiredMark /></h2>
      <p>You get two small files: one for the song, and one for your artist page, which lists your music. Both go online, in the same place if you can.</p>
      <fieldset className="start-choice" aria-describedby={errors.place && 'start-place-error'}>
        <legend className="start-sr">Do you know the folder of the two files?</legend>
        <label className="start-check">
          <input id="start-place" type="radio" name="place" required checked={draft.place === 'folder'} onChange={() => update({ place: 'folder' })} />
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
          <input type="radio" name="place" required checked={draft.place === 'later'} onChange={() => update({ place: 'later' })} />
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
      <p className="start-hint">If you change an answer after this, download both files again. The files keep their names. If your browser adds a number to a name, take the number out before you upload the file.</p>
    </>
  );
}

type Checks = Partial<Record<StartFile, FileCheck>>;

/** Put both feeds in the editor's drafts and open it. False when the browser cannot store them. */
function openInEditor(draft: StartDraft): boolean {
  const { album, publisher } = buildStartFeeds(draft);
  const urls = startFeedUrls(draft);
  const before = albumStorage.load();
  if (!albumStorage.save(album)) return false;
  if (!feedTypeStorage.save('album') || !publisherStorage.save({ ...publisher, sourceUrl: urls.artist || undefined })) {
    if (before) albumStorage.save(before);
    else albumStorage.clear();
    return false;
  }
  // Credentials of another feed that was imported before must not save over it.
  pendingHostedStorage.clear();
  welcomeStorage.markSeen();
  window.location.assign('/');
  return true;
}

/** What to ask before the editor's drafts are replaced, or null when they hold nothing. */
function editorQuestion(draft: StartDraft): string | null {
  const album = albumStorage.load();
  const publisher = publisherStorage.load();
  if (!hasEditorWork(album, publisher)) return null;
  const otherAlbum = hasEditorWork(album, null) && album?.podcastGuid !== draft.songFeedGuid;
  const otherPublisher = hasEditorWork(null, publisher) && publisher?.podcastGuid !== draft.artistFeedGuid;
  if (!otherAlbum && !otherPublisher) {
    return 'This song is in the editor already. If you changed the song or your artist page there, those changes are lost. Replace them?';
  }
  const name = (otherAlbum && album?.title?.trim()) || (otherPublisher && publisher?.title?.trim());
  return `The editor holds other work in this browser${name ? `: ${name}` : ''}. If you did not save it, it is lost. Replace it with your new song?`;
}

function EditorButton({ draft }: { draft: StartDraft }) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    const question = editorQuestion(draft);
    if (question && !window.confirm(question)) return;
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

/** What a check or an announcement is about: these files at these addresses. */
function subjectOf(draft: StartDraft): string {
  const { song, artist } = startFeedUrls(draft);
  return [draft.changedAt, song, artist].join(' ');
}

export function OnlineStep({ draft, update, errors, attempt }: StepProps) {
  const names = startFileNames(draft);
  const urls = startFeedUrls(draft);
  const subject = subjectOf(draft);
  const [found, setFound] = useState<{ subject: string; checks: Checks }>({ subject: '', checks: {} });
  const [busy, setBusy] = useState<'check' | 'tell' | null>(null);
  const [answer, setAnswer] = useState<{ subject: string; refused: StartFile | null; message: string } | null>(null);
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

  /** After an unsure send. The files are the same, so the old results would still count: clear them. */
  const checkAgain = () => {
    setFound({ subject: '', checks: {} });
    update({ told: { song: 'no', artist: 'no' } });
    void check();
  };

  const tell = async () => {
    setBusy('tell');
    setAnswer(null);
    let songTold = draft.told.song !== 'no';
    for (const which of FILES) {
      if (draft.told[which] !== 'no') continue;
      let result = await tellApps(urls[which], which, draft, said?.refused === which);
      // MSP could not read this file in the check, and the button said "anyway". A file that is not there is another matter.
      const unread = checks[which]?.state === 'unread';
      if (unread && result.state === 'refused' && !result.missing) result = await tellApps(urls[which], which, draft, true);
      if (result.state !== 'told') {
        const about = which === 'song' ? 'Your song was not sent.' : songTold ? 'Your song was sent, but your artist page was not.' : 'Your artist page was not sent.';
        // The server reads the file once more, so its answer can differ from the check above it.
        const again = result.state === 'refused' && checks[which]?.state === 'ok' ? ' The check worked, but MSP reads the file again before it sends it, and that failed.' : '';
        setAnswer({ subject, refused: result.state === 'refused' ? which : null, message: `${about}${again} ${result.message}` });
        break;
      }
      if (which === 'song') songTold = true;
      // An answer or address that changed meanwhile is another file, and the apps do not know that one.
      update(now => (subjectOf(now) === subject ? { told: { ...now.told, [which]: result.sure && !unread ? 'yes' : 'unsure' } } : {}));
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
            : 'MSP told the music apps, but is not sure that they can read your files.'}
        </p>
        {!sure && (
          <div className="start-unsure">
            <p>Look for your song in a music app tomorrow. If it is not there, the website may block the apps: look for "bot protection" in its settings, or ask your website host. Then check your files again here.</p>
            <button type="button" className="btn btn-primary" onClick={checkAgain}>Check my files again</button>
          </div>
        )}
        <h2>Keep these two addresses</h2>
        <dl className="start-answers">
          {FILES.map(which => <div key={which} className="start-answer"><dt>{FILE_LABEL[which]}</dt><dd><Address url={urls[which]} /></dd></div>)}
        </dl>
        <p>Leave both files online, and do not rename them. You need your artist page again for your next release.</p>
        <p>These pages are for your first song only. A new start here makes a new artist page. Do not upload it over this one: this song would lose its artist page.</p>
        <h2>Do you want to add more?</h2>
        <p>Lyrics, credits and more are in the editor. After a change there, download the file and upload it over the old one.</p>
        <p>For your next song, use the editor too: make the song there, and add it to your artist page, which the editor calls Publisher.</p>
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
      <p className="start-hint">
        {draft.place === 'folder' ? 'Not the right addresses, or do you need the files again?' : 'Do you need the files again?'} <a href="#check">Go back one page</a>.
      </p>
      <div className="start-downloads">
        {/* A submit button, so that Enter in an address field presses it. */}
        <button type="submit" className={`btn ${canTell ? 'btn-secondary' : 'btn-primary'}`} disabled={busy !== null} onClick={() => void check()}>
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
