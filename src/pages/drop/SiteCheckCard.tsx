import { useRef, useState } from 'react';
import { musicFolderUrl, siteProblem } from '../../utils/dropRelease';
import { checkSite, siteAdvice, type SiteAdvice } from '../../utils/siteCheck';
import { createStartDraft } from '../../utils/startFeeds';
import { TextField } from '../start/fields';

/** The check of an address does not depend on the release. */
const BASE = createStartDraft('en');

interface SiteCheckCardProps {
  /** In the guide: no title, and words that do not speak of the answers on "Add your songs". */
  guide?: boolean;
  onSeen?: (site: string, advice: SiteAdvice) => void;
}

/** An artist often does not know what their website is made with, so MSP looks. */
export function SiteCheckCard({ guide = false, onSeen }: SiteCheckCardProps) {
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
    const wrong = siteProblem(asked, BASE);
    // The guide has no answers to choose.
    setError((guide ? wrong?.replace(/ Choose “.*$/, ' This guide is for you.') : wrong) ?? undefined);
    if (wrong || said === 'busy') return;
    setSaid('busy');
    const advice = siteAdvice(await checkSite(new URL(musicFolderUrl(asked)).hostname), guide);
    // Another address was typed while MSP looked.
    if (latest.current !== asked) return;
    setSaid(advice);
    onSeen?.(asked, advice);
  };
  return (
    <section className="start-card drop-site" onKeyDown={e => {
      // Enter asks for the check. In the form it would go to the next page.
      if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
      e.preventDefault();
      void look();
    }}>
      {!guide && <h2>Do you already have a website?</h2>}
      <TextField name="look" label={guide ? 'What is the address of your website?' : 'See if it can hold your songs'} optional={!guide} kind="url" value={typed} error={error} placeholder="yourband.com" onChange={change} />
      <button type="button" className="btn btn-secondary" disabled={said === 'busy'} onClick={() => void look()}>{said === 'busy' ? 'MSP looks at it…' : 'Check my website'}</button>
      <div role="status">
        {said && said !== 'busy' && <><h3>{said.title}</h3>{said.lines.map(line => <p key={line}>{line}</p>)}</>}
      </div>
    </section>
  );
}
