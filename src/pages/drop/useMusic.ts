import { useEffect, useRef, useState } from 'react';
import { NO_MUSIC, type Music } from '../../utils/dropCatalog';
import { loadMusic, ownsMusic, saveMusic, takeMusic } from '../../utils/dropStore';

/** Does this browser keep the music? `other`: a newer tab has it open, and only that one keeps it. */
export type Kept = 'yes' | 'saving' | 'no' | 'other';

/** The music on the page. Every change goes into the browser's own storage. */
export function useMusic() {
  const [music, setMusic] = useState<Music>(NO_MUSIC);
  const [loading, setLoading] = useState(true);
  const [kept, setKept] = useState<Kept>('yes');
  /** What the storage has. */
  const stored = useRef<Music>(NO_MUSIC);

  useEffect(() => {
    let gone = false;
    // First the music is this tab's, then it is read: an older tab writes nothing after that.
    void takeMusic(() => setKept('other')).then(() => loadMusic().catch(() => null)).then(found => {
      if (gone) return;
      stored.current = found ?? NO_MUSIC;
      setMusic(stored.current);
      setLoading(false);
    });
    return () => { gone = true; };
  }, []);

  useEffect(() => {
    if (loading || kept === 'other' || stored.current === music) return;
    let late = false;
    const timer = window.setTimeout(() => {
      if (!ownsMusic()) return;
      setKept('saving');
      saveMusic(music).then(() => { stored.current = music; return 'yes' as const; }, () => 'no' as const).then(answer => { if (!late) setKept(answer); });
    }, 250);
    return () => { late = true; window.clearTimeout(timer); };
    // `kept` is an answer of this effect, not a reason to save again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [music, loading]);

  return { music, setMusic, loading, kept };
}
