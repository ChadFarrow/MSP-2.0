import { useEffect, useState } from 'react';
import { askable, checkSupport, type Found, type SupportKind } from '../../utils/supportCheck';
import { useSettled } from '../start/useSettled';

/** Under a support field: does what the artist typed exist? It never stops them alone (see DropPage). */
export function SupportNote({ kind, value: typed }: { kind: SupportKind; value: string }) {
  const value = askable(kind, typed);
  const settled = useSettled(value, 800);
  const [said, setSaid] = useState<{ value: string; found: Found } | null>(null);
  useEffect(() => {
    if (!settled) return;
    let current = true;
    void checkSupport(kind, settled).then(found => { if (current) setSaid({ value: settled, found }); });
    return () => { current = false; };
  }, [kind, settled]);

  const found = said?.value === value ? said.found : null;
  return (
    <div role="status" className="drop-support">
      {value && settled === value && !found && <p className="start-hint">MSP looks if this exists…</p>}
      {value && found && (kind === 'address' ? <WalletNote found={found} host={value.split('@')[1]} /> : <PageNote found={found} url={value} />)}
    </div>
  );
}

function WalletNote({ found, host }: { found: Found; host: string }) {
  if (found === 'yes') return <p className="start-ok">{host} knows this address, and it can take payments.</p>;
  if (found === 'no') return <p className="start-error">MSP does not find this address at {host}. Look at the spelling, or copy the address from your wallet.</p>;
  return <p className="start-note">MSP could not ask {host} now. Look at the spelling yourself.</p>;
}

function PageNote({ found, url }: { found: Found; url: string }) {
  const open = <a href={url} target="_blank" rel="noopener noreferrer">Open it in a new tab</a>;
  if (found === 'yes') return <p className="start-ok">MSP found this page. {open} to see that it is yours.</p>;
  if (found === 'no') return <p className="start-error">There is no page at this address. Look at the spelling, or copy the address from your browser.</p>;
  return <p className="start-note">This website does not tell MSP if the page is there. {open} to see that it is yours.</p>;
}
