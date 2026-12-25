import { useCallback, useEffect, useState } from 'react';
import { loadClient, makeStorage, signInUrl, takeAnswer, type Client, type Storage } from '../../utils/cloudStorage';

export interface StorageLink {
  /** Null: this MSP has no sign-in at Cloudflare. */
  client: Client | null;
  /** `leaving`: the browser goes to Cloudflare. `making`: MSP makes the storage. */
  busy: 'leaving' | 'making' | null;
  problem: string;
  /** Lives as long as the page. After a new start of the page the artist connects again. */
  storage: Storage | null;
  connect: () => void;
  /** The key is too old. */
  drop: () => void;
}

// Once for each load of the page, because the answer works once. React runs an effect twice while developing.
let answer: ReturnType<typeof takeAnswer> | undefined;
const firstAnswer = () => (answer === undefined ? (answer = takeAnswer()) : answer);

/** The connection to the artist's own Cloudflare storage. `artist`: null while the music is still being opened. */
export function useStorage(artist: string | null, onBack: () => void, onStorage: (storage: Storage) => void): StorageLink {
  const [client, setClient] = useState<Client | null>(null);
  const [back] = useState(firstAnswer);
  const [busy, setBusy] = useState<StorageLink['busy']>(back && 'code' in back ? 'making' : null);
  const [problem, setProblem] = useState(back && 'problem' in back ? back.problem : '');
  const [storage, setStorage] = useState<Storage | null>(null);
  const ready = artist !== null;

  useEffect(() => { void loadClient().then(setClient); }, []);

  useEffect(() => {
    if (!ready || !answer) return;
    const given = answer;
    answer = null;
    onBack();
    if (!('code' in given)) return;
    void makeStorage(given, artist).then(result => {
      setBusy(null);
      if ('problem' in result) {
        setProblem(result.problem);
        return;
      }
      setStorage(result.storage);
      onStorage(result.storage);
    });
    // Once, when the music is open: the other values are those of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const connect = useCallback(() => {
    if (!client) return;
    setBusy('leaving');
    setProblem('');
    signInUrl(client).then(url => window.location.assign(url), () => {
      setBusy(null);
      setProblem('This browser did not open the sign-in page. Allow this website to store data, then try again.');
    });
  }, [client]);
  const drop = useCallback(() => setStorage(null), []);

  // Back from Cloudflare with the Back button of the browser: the page can be the same one as before.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(null); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  return { client, busy, problem, storage, connect, drop };
}
