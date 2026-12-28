import { useEffect, useState } from 'react';
import { domainProblem } from '../../utils/supportCheck';
import { useSettled } from '../start/useSettled';

/** Under the domain: is it at Cloudflare? Any name is good, so MSP cannot judge the spelling, only look for the domain. It warns, and never stops the artist: a new domain can be missing for some minutes. */
export function DomainNote({ typed }: { typed: string }) {
  const settled = useSettled(typed.trim(), 500);
  const [said, setSaid] = useState<{ typed: string; problem: 'no' | 'elsewhere' | null } | null>(null);
  useEffect(() => {
    let current = true;
    void domainProblem(settled).then(problem => { if (current) setSaid({ typed: settled, problem }); });
    return () => { current = false; };
  }, [settled]);

  const problem = said?.typed === typed.trim() ? said.problem : null;
  return (
    <div role="status" className="drop-support">
      {problem === 'no' && <p className="start-note">MSP does not find this domain. Look at the spelling. Did you buy it a moment ago? Then connect anyway.</p>}
      {problem === 'elsewhere' && <p className="start-note">This domain is not at Cloudflare. Look at the spelling. A domain from another company works only when Cloudflare manages it.</p>}
    </div>
  );
}
