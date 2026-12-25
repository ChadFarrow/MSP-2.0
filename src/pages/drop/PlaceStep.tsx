import { useRef, useState } from 'react';
import type { Catalog } from '../../utils/dropCatalog';
import { musicFolderUrl, MUSIC_FOLDER, siteProblem } from '../../utils/dropRelease';
import { checkSite, siteAdvice, type SiteAdvice } from '../../utils/siteCheck';
import { startFeedUrls } from '../../utils/startFeeds';
import { isFreeAddress } from '../../utils/cloudStorage';
import { TextField } from '../start/fields';
import { ConnectCard } from './ConnectCard';
import type { StorageLink } from './useStorage';

/** Where can the folder go? */
export type Home = 'cloudflare' | 'folder' | 'builder' | 'none';
const CLOUDFLARE = { value: 'cloudflare', label: 'In my own storage at Cloudflare', hint: 'The easy way: you sign in, and MSP puts your files there. It is like your own Google Drive, but music apps can play from it.' } as const;
const HOMES: { value: Home; label: string; hint: string }[] = [
  { value: 'folder', label: 'On my website, where I can upload a folder', hint: 'Your web host gives you a file manager or FTP.' },
  { value: 'builder', label: 'My website is made with Wix, Squarespace or a similar tool', hint: 'You make pages there, but you do not see folders.' },
  { value: 'none', label: 'I have no website', hint: 'Bandcamp or a social page is not a website of your own.' }
];

interface PlaceStepProps {
  link: StorageLink;
  /** Does this browser keep the music? */
  kept: boolean;
  home: Home | null;
  setHome: (home: Home | null) => void;
  site: string;
  setSite: (site: string) => void;
  /** What a download now would make, with the address in it. */
  now: Catalog;
  wrong: boolean;
  error?: string;
  asked: boolean;
  saveCopy: () => Promise<void>;
}

/** An artist often does not know what their website is made with, so MSP looks. */
function SiteCheckCard({ base, onSeen }: { base: Catalog['releases'][0]; onSeen: (site: string, advice: SiteAdvice) => void }) {
  const [typed, setTyped] = useState('');
  const [said, setSaid] = useState<SiteAdvice | 'busy' | null>(null);
  const [error, setError] = useState<string>();
  const latest = useRef('');
  const change = (value: string) => {
    // The field tidies its text when it loses the focus, also when the artist presses the button.
    if (value.trim() !== latest.current) {
      setSaid(null);
      setError(undefined);
    }
    latest.current = value.trim();
    setTyped(value);
  };
  const look = async () => {
    const asked = latest.current;
    const wrong = siteProblem(asked, base);
    setError(wrong ?? undefined);
    if (wrong || said === 'busy') return;
    setSaid('busy');
    const advice = siteAdvice(await checkSite(new URL(musicFolderUrl(asked)).hostname));
    // Another address was typed while MSP looked.
    if (latest.current !== asked) return;
    setSaid(advice);
    onSeen(asked, advice);
  };
  return (
    <section className="start-card drop-site" onKeyDown={e => {
      // Enter asks for the check. In the form it would go to the next page.
      if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
      e.preventDefault();
      void look();
    }}>
      <h2>Do you already have a website?</h2>
      <TextField name="look" label="See if it can hold your songs" optional kind="url" value={typed} error={error} placeholder="yourband.com" onChange={change} />
      <button type="button" className="btn btn-secondary" disabled={said === 'busy'} onClick={() => void look()}>{said === 'busy' ? 'MSP looks at it…' : 'Check my website'}</button>
      <div role="status">
        {said && said !== 'busy' && <><h3>{said.title}</h3>{said.lines.map(line => <p key={line}>{line}</p>)}</>}
      </div>
    </section>
  );
}

/** One question before the ZIP, so that nobody learns after the download that their website cannot hold a folder. */
export function PlaceStep({ link, kept, home, setHome, site, setSite, now, wrong, error, asked, saveCopy }: PlaceStepProps) {
  const [copy, setCopy] = useState<'busy' | 'done' | 'failed' | null>(null);
  /** The website that MSP found. It is the address only when the artist says that a folder can go there. */
  const [found, setFound] = useState('');
  const direct = link.client !== null || home === 'cloudflare';
  const choose = (value: Home) => {
    setHome(value);
    if (value === 'folder' && found && !site.trim()) setSite(found);
  };
  const save = async () => {
    setCopy('busy');
    setCopy(await saveCopy().then(() => 'done' as const, () => 'failed' as const));
  };
  return (
    <>
      <p className="start-lead">The apps play your songs from a place that is yours. MSP does not keep a copy.</p>
      <SiteCheckCard base={now.releases[0]} onSeen={(seen, { answer }) => {
        if (answer === 'builder') setHome('builder');
        // Another website than the one before: that answer was not about this one.
        else if (answer === 'maybe' && home === 'builder') setHome(null);
        setFound(answer === 'maybe' ? seen : '');
      }} />
      <fieldset className="start-choice drop-homes">
        <legend className="start-sr">Where will your songs live?</legend>
        {[...(direct ? [CLOUDFLARE] : []), ...HOMES].map(({ value, label, hint }, i) => (
          <label key={value} className={`start-check${home === value ? ' drop-home-now' : ''}`}>
            <input id={i === 0 ? 'start-home' : undefined} type="radio" name="home" checked={home === value} onChange={() => choose(value)} />
            <span><strong>{label}</strong><br />{hint}{value === 'folder' && !direct && ' Storage that you own, such as Cloudflare R2, is also right.'}</span>
          </label>
        ))}
      </fieldset>
      {asked && !home && <p className="start-error" role="alert">Choose one of the answers.</p>}
      {home === 'cloudflare' && <ConnectCard link={link} kept={kept} address={isFreeAddress(site) ? site : ''} />}
      {home === 'folder' && (
        <TextField name="site" label="What is the address of your website?" kind="url" value={site} error={error} placeholder="https://yourwebsite.com"
          hint="Or the address of a folder there, if your website gives you one for your files." onChange={setSite} />
      )}
      {home === 'folder' && !wrong && (
        <section className="start-card drop-addresses">
          <h2>Your folder <code>{MUSIC_FOLDER}</code> will be at</h2>
          <p><code>{now.releases[0].folderUrl}</code></p>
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
          <p>{home === 'builder' ? 'Keep your website as it is. Your songs can live beside it, in storage that you own.' : 'You can have storage that you own, without a website.'} Cloudflare R2 is one. The first 10 GB are free. Cloudflare still asks for a way to pay, such as a card or PayPal, but you pay only when you use more than that. You also need a domain of your own, such as yourband.com.</p>
          {direct ? <p><button type="button" className="start-link" onClick={() => choose('cloudflare')}>Use my own storage at Cloudflare</button></p>
            : <p><a href="/start/r2" target="_blank" rel="noopener noreferrer">Read the guide for Cloudflare R2</a>. You do that setup only once. When you have your address, come back and choose the first answer.</p>}
          <p>Take a copy of your work with you. It is one ZIP file, and MSP opens it again on any computer.</p>
          <button type="button" className="btn btn-primary" disabled={copy === 'busy'} onClick={() => void save()}>{copy === 'busy' ? 'Making your ZIP file…' : 'Save a copy'}</button>
          {copy === 'done' && <p className="start-ok">✓ The ZIP file is in your downloads.</p>}
          {copy === 'failed' && <p className="start-error">MSP could not make the ZIP file. Close other programs or tabs, then try again.</p>}
        </section>
      )}
    </>
  );
}
