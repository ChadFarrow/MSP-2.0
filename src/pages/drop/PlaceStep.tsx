import { useState } from 'react';
import type { Catalog } from '../../utils/dropCatalog';
import { musicFolderUrl, MUSIC_FOLDER } from '../../utils/dropRelease';
import { startFeedUrls } from '../../utils/startFeeds';
import { TextField } from '../start/fields';

/** Where can the folder go? */
export type Home = 'folder' | 'builder' | 'none';
const HOMES: { value: Home; label: string; hint: string }[] = [
  { value: 'folder', label: 'On my website, where I can upload a folder', hint: 'Your web host gives you a file manager or FTP. Storage that you own, such as Cloudflare R2, is also right.' },
  { value: 'builder', label: 'My website is made with Wix, Squarespace or a similar tool', hint: 'You make pages there, but you do not see folders.' },
  { value: 'none', label: 'I have no website', hint: 'Bandcamp or a social page is not a website of your own.' }
];

interface PlaceStepProps {
  home: Home | null;
  setHome: (home: Home) => void;
  site: string;
  setSite: (site: string) => void;
  /** What a download now would make, with the address in it. */
  now: Catalog;
  wrong: boolean;
  error?: string;
  asked: boolean;
  saveCopy: () => Promise<void>;
}

/** One question before the ZIP, so that nobody learns after the download that their website cannot hold a folder. */
export function PlaceStep({ home, setHome, site, setSite, now, wrong, error, asked, saveCopy }: PlaceStepProps) {
  const [copy, setCopy] = useState<'busy' | 'done' | 'failed' | null>(null);
  const save = async () => {
    setCopy('busy');
    setCopy(await saveCopy().then(() => 'done' as const, () => 'failed' as const));
  };
  return (
    <>
      <p className="start-lead">The apps play your songs from a place that is yours. MSP does not keep a copy.</p>
      <fieldset className="start-choice drop-homes">
        <legend className="start-sr">Where will your songs live?</legend>
        {HOMES.map(({ value, label, hint }, i) => (
          <label key={value} className={`start-check${home === value ? ' drop-home-now' : ''}`}>
            <input id={i === 0 ? 'start-home' : undefined} type="radio" name="home" checked={home === value} onChange={() => setHome(value)} />
            <span><strong>{label}</strong><br />{hint}</span>
          </label>
        ))}
      </fieldset>
      {asked && !home && <p className="start-error" role="alert">Choose one of the three answers.</p>}
      {home === 'folder' && (
        <TextField name="site" label="What is the address of your website?" kind="url" value={site} error={error} placeholder="https://yourwebsite.com"
          hint="Or the address of a folder there, if your website gives you one for your files." onChange={setSite} />
      )}
      {home === 'folder' && !wrong && (
        <section className="start-card drop-addresses">
          <h2>Your folder <code>{MUSIC_FOLDER}</code> will be at</h2>
          <p><code>{musicFolderUrl(site)}</code></p>
          <details>
            <summary>See the address of each file for the apps</summary>
            <ul>
              {now.releases.map(draft => <li key={draft.releaseFeedGuid}><code>{startFeedUrls(draft).release}</code></li>)}
              <li><code>{startFeedUrls(now.releases[0]).artist}</code></li>
            </ul>
          </details>
        </section>
      )}
      {(home === 'builder' || home === 'none') && (
        <section className="start-card drop-again" role="status">
          <h2>{home === 'builder' ? 'Such a website has no place for a folder' : 'You need a place for your songs'}</h2>
          <p>{home === 'builder' ? 'Keep your website as it is. Your songs can live beside it, in storage that you own.' : 'You can have storage that you own, without a website.'} Cloudflare R2 is one. The first 10 GB are free, but Cloudflare asks for a payment card, and you need a web name of your own.</p>
          <p><a href="/start/r2" target="_blank" rel="noopener noreferrer">Read the guide for Cloudflare R2</a>. You do that setup only once. When you have your address, come back and choose the first answer.</p>
          <p>Take a copy of your work with you. It is one ZIP file, and MSP opens it again on any computer.</p>
          <button type="button" className="btn btn-primary" disabled={copy === 'busy'} onClick={() => void save()}>{copy === 'busy' ? 'Making your ZIP file…' : 'Save a copy'}</button>
          {copy === 'done' && <p className="start-ok">✓ The ZIP file is in your downloads.</p>}
          {copy === 'failed' && <p className="start-error">MSP could not make the ZIP file. Close other programs or tabs, then try again.</p>}
        </section>
      )}
    </>
  );
}
