import { useCallback, useEffect, useRef, useState } from 'react';
import { endKey, forgetStorage, loadClient, makeStorage, plainDomain, recallStorage, rememberStorage, signInUrl, takeAnswer, type Client, type Storage, type Why } from '../../utils/cloudStorage';

export interface StorageLink {
  /** Null: this MSP has no sign-in at Cloudflare, or does not answer. Undefined: MSP still asks. */
  client: Client | null | undefined;
  /** `leaving`: the browser goes to Cloudflare. `making`: MSP makes the storage, or finds it again. `opening`: MSP opens the music in it. */
  busy: 'leaving' | 'making' | 'opening' | null;
  problem: string;
  /** Lives as long as the tab, also through a refresh. */
  storage: Storage | null;
  /** The domain as typed. Empty: MSP takes the one that is connected already, or the free address. */
  domain: string;
  setDomain: (domain: string) => void;
  /** `address`: the host of the storage that the music has now. Without it, what is typed. */
  connect: (address?: string, why?: Why) => void;
  /** The key is too old. */
  drop: () => void;
  /** Files are on their way: no sign-out now. */
  sending: boolean;
  /** Runs the upload, and keeps the artist signed in until it is done. */
  during: <T>(upload: () => Promise<T>) => Promise<T>;
  /** The artist signs out: ends the key here, in the storage and in the other tabs of this browser. False: the storage did not hear it. */
  signOut: () => Promise<boolean>;
}

/** A sign-in is only two clicks, so the page does not stay open for the next person (Chad, 2026-12-28). */
const IDLE_MS = 30 * 60_000;

// Once for each load of the page, because the answer works once. React runs an effect twice while developing.
let answer: ReturnType<typeof takeAnswer> | undefined;
const firstAnswer = () => (answer === undefined ? (answer = takeAnswer()) : answer);

/** Between the tabs of this browser. Each tab has its own sign-in, and a new tab has none, but the artist sees the same music in it: one press on "Sign out" is for all. */
const TABS = 'msp2-sign-out';
/** This tab hears its own message too. */
const ME = String(Math.random());

/** The sign-in from before a refresh. A tab that was closed and opened again has it too, so its time counts. */
const lastStorage = (): Storage | null => {
  const last = recallStorage();
  return last && Date.now() - last.used <= IDLE_MS ? last.storage : null;
};

/** The connection to the artist's own Cloudflare storage. `artist`: null while the music is still being opened. `onBack`: from the page of Cloudflare; without a reason, the page to set it up. `onIdle`: MSP signed the artist out. */
export function useStorage(artist: string | null, onBack: (why?: Why) => void, onStorage: (storage: Storage, known: boolean, why?: Why) => Promise<void>, onIdle: () => void): StorageLink {
  const [client, setClient] = useState<Client | null>();
  const [back] = useState(firstAnswer);
  const [busy, setBusy] = useState<StorageLink['busy']>(back && 'code' in back ? 'making' : null);
  const [problem, setProblem] = useState(back && 'problem' in back ? back.problem : '');
  const [storage, setStorage] = useState<Storage | null>(() => (back && 'code' in back ? null : lastStorage()));
  const [domain, setTyped] = useState(back?.domain ?? '');
  const ready = artist !== null;

  useEffect(() => { void loadClient().then(setClient); }, []);
  useEffect(() => {
    const last = recallStorage();
    if (!last || lastStorage()) return;
    forgetStorage();
    void endKey(last.storage);
  }, []);

  useEffect(() => {
    if (!ready || !answer) return;
    const given = answer;
    answer = null;
    onBack(given.why);
    if (!('code' in given)) return;
    void makeStorage(given, artist).then(result => {
      if ('problem' in result) {
        setBusy(null);
        setProblem(result.problem);
        setStorage(lastStorage());
        if (result.nothing) onBack();
        return;
      }
      setStorage(result.storage);
      setTyped('');
      setBusy('opening');
      void onStorage(result.storage, result.known, given.why).finally(() => setBusy(null));
    });
    // Once, when the music is open: the other values are those of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const connect = useCallback((address?: string, why?: Why) => {
    if (!client) return;
    const wanted = address ?? (domain.trim() ? plainDomain(domain) : '');
    if (wanted === null) {
      setProblem('This is not a domain. It looks like this: yourband.com');
      return;
    }
    setBusy('leaving');
    setProblem('');
    signInUrl(client, wanted, why).then(url => window.location.assign(url), () => {
      setBusy(null);
      setProblem('This browser did not open the sign-in page. Allow this website to store data, then try again.');
    });
  }, [client, domain]);
  const setDomain = useCallback((typed: string) => { setTyped(typed); setProblem(''); }, []);
  const drop = useCallback(() => {
    forgetStorage();
    setStorage(null);
  }, []);
  const [sending, setSending] = useState(false);
  const during = useCallback(async <T,>(upload: () => Promise<T>): Promise<T> => {
    setSending(true);
    try {
      return await upload();
    } finally {
      setSending(false);
    }
  }, []);
  const end = useCallback(async () => {
    forgetStorage();
    setStorage(null);
    return storage ? endKey(storage) : true;
  }, [storage]);
  const signOut = useCallback(() => {
    const tabs = new BroadcastChannel(TABS);
    tabs.postMessage(ME);
    tabs.close();
    return end();
  }, [end]);
  /** Another tab signed out during an upload here. The upload goes on, and then the sign-in ends. */
  const ending = useRef(false);
  useEffect(() => {
    if (!storage) return;
    if (ending.current && !sending) {
      ending.current = false;
      void end();
      return;
    }
    const tabs = new BroadcastChannel(TABS);
    tabs.onmessage = ({ data }) => {
      if (data === ME) return;
      if (sending) ending.current = true;
      else void end();
    };
    return () => tabs.close();
  }, [storage, sending, end]);

  const idle = useRef(onIdle);
  useEffect(() => { idle.current = onIdle; });
  useEffect(() => {
    if (!storage) return;
    let used = Date.now();
    // An upload is use of the page, also when nobody touches it.
    const save = () => rememberStorage(storage, sending ? Date.now() : used);
    save();
    window.addEventListener('pagehide', save);
    if (sending) return () => window.removeEventListener('pagehide', save);
    // Also at the first move after the computer slept: that is no use of the page before the look at the time.
    const look = (event?: Event) => {
      if (Date.now() - used > IDLE_MS) {
        void end();
        idle.current();
      } else if (event) used = Date.now();
    };
    const timer = window.setInterval(() => look(), 30_000);
    const signs = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const sign of signs) window.addEventListener(sign, look, { passive: true });
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', save);
      for (const sign of signs) window.removeEventListener(sign, look);
    };
  }, [storage, sending, end]);

  // Back from Cloudflare with the Back button of the browser: the page can be the same one as before.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(null); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  return { client, busy, problem, storage, domain, setDomain, connect, drop, sending, during, signOut };
}
