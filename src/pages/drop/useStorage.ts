import { useCallback, useEffect, useState } from 'react';
import { loadClient, makeStorage, plainDomain, signInUrl, takeAnswer, type Client, type Storage } from '../../utils/cloudStorage';

export interface StorageLink {
  /** Null: this MSP has no sign-in at Cloudflare, or does not answer. Undefined: MSP still asks. */
  client: Client | null | undefined;
  /** `leaving`: the browser goes to Cloudflare. `making`: MSP makes the storage. */
  busy: 'leaving' | 'making' | null;
  problem: string;
  /** Lives as long as the page. After a new start of the page the artist connects again. */
  storage: Storage | null;
  /** The domain as typed. Empty: MSP takes the one that is connected already, or the free address. */
  domain: string;
  setDomain: (domain: string) => void;
  /** `address`: the host of the storage that the music has now. Without it, what is typed. `update`: go on with the update after the sign-in. */
  connect: (address?: string, update?: boolean) => void;
  /** The key is too old. */
  drop: () => void;
}

// Once for each load of the page, because the answer works once. React runs an effect twice while developing.
let answer: ReturnType<typeof takeAnswer> | undefined;
const firstAnswer = () => (answer === undefined ? (answer = takeAnswer()) : answer);

/** The connection to the artist's own Cloudflare storage. `artist`: null while the music is still being opened. */
export function useStorage(artist: string | null, onBack: () => void, onStorage: (storage: Storage, update: boolean) => void): StorageLink {
  const [client, setClient] = useState<Client | null>();
  const [back] = useState(firstAnswer);
  const [busy, setBusy] = useState<StorageLink['busy']>(back && 'code' in back ? 'making' : null);
  const [problem, setProblem] = useState(back && 'problem' in back ? back.problem : '');
  const [storage, setStorage] = useState<Storage | null>(null);
  const [domain, setTyped] = useState(back?.domain ?? '');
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
      setTyped('');
      onStorage(result.storage, given.update === true);
    });
    // Once, when the music is open: the other values are those of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const connect = useCallback((address?: string, update = false) => {
    if (!client) return;
    const wanted = address ?? (domain.trim() ? plainDomain(domain) : '');
    if (wanted === null) {
      setProblem('This is not a domain. It looks like this: yourband.com');
      return;
    }
    setBusy('leaving');
    setProblem('');
    signInUrl(client, wanted, update).then(url => window.location.assign(url), () => {
      setBusy(null);
      setProblem('This browser did not open the sign-in page. Allow this website to store data, then try again.');
    });
  }, [client, domain]);
  const setDomain = useCallback((typed: string) => { setTyped(typed); setProblem(''); }, []);
  const drop = useCallback(() => setStorage(null), []);

  // Back from Cloudflare with the Back button of the browser: the page can be the same one as before.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(null); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  return { client, busy, problem, storage, domain, setDomain, connect, drop };
}
