import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { artistChanged, changeRelease, isSaved, letGo, newEntry, NO_MUSIC, notHere, sameContent, settle, takeCatalog, withTold, type Music } from '../utils/dropCatalog';
import { droppedFiles, readFiles, readPhoto, withFound, withOne, type FoundFiles } from '../utils/dropFiles';
import { readStored } from '../utils/dropOnline';
import { isZip, openFrom, openMusic, unzip, type Given } from '../utils/dropOpen';
import { artistProblems, hasOwnSupport, isTaken, missingFields, musicFolderUrl, ownSupportProblems, releaseName, sharedSupport, siteProblem, type DropRelease } from '../utils/dropRelease';
import { isDirect, isFreeAddress, isOverFreeLimit, SendError, sendMusic, type Sending, type Storage } from '../utils/cloudStorage';
import { missingSupport } from '../utils/supportCheck';
import { KeepError, keepOnline, keptFiles, takeFresh } from '../utils/dropMerge';
import { listFile, makeZip, MAX_ZIP_BYTES, type MusicFile } from '../utils/dropZip';
import { createStartDraft, releaseTitle, type Told } from '../utils/startFeeds';
import { AddView } from './drop/AddView';
import { ArtistStep } from './drop/ArtistStep';
import { DoneStep } from './drop/DoneStep';
import { MusicStep } from './drop/MusicStep';
import { OnlineStep } from './drop/OnlineStep';
import { PickSong } from './drop/PickSong';
import { PlaceStep } from './drop/PlaceStep';
import { SongsStep } from './drop/SongsStep';
import { UpdateDialog } from './drop/UpdateDialog';
import { StartAlbum, StartMore, StartView } from './drop/StartView';
import { blankEntry, lookCatalog, PAGES } from './drop/look';
import { useMusic } from './drop/useMusic';
import { keepAwake } from '../utils/keepAwake';
import { useStorage } from './drop/useStorage';
import './start.css';
import './drop/drop.css';

// The 192px logo in public/, never assets/msp-logo.png (1.8 MB, see CLAUDE.md).
const mspLogo = '/msp-logo-192.png';

type View = 'start' | 'music' | 'songs' | 'artist' | 'place' | 'online' | 'done';
const STEPS: { view: View; name: string }[] = [{ view: 'place', name: 'Your storage' }, { view: 'songs', name: 'Your songs' }, { view: 'artist', name: 'Your artist page' }, { view: 'online', name: 'Put it online' }];
const TITLES: Record<Exclude<View, 'done'>, string> = {
  start: 'Put your music in decentralized music apps', music: 'Your music', songs: 'Is this right?', artist: 'Your artist page', place: 'Connect your Cloudflare account', online: 'Put it online'
};

/** For the check of an address before the first song: it does not depend on the release. */
const NO_RELEASE = createStartDraft('en');

type Base = Music['entries'][number]['base'];
/** What the page of a release still needs, by the id of its field. */
const releaseProblems = (r: DropRelease, base: Base): string[] => [...missingFields(r), ...Object.keys(ownSupportProblems(r, base))];
const problems = (r: DropRelease, base: Base): string[] => [...releaseProblems(r, base), ...Object.keys(artistProblems(r, base))];

const NOT_FOUND = {
  website: 'There is no page at the address of your website.',
  supportUrl: 'There is no page at your support link.',
  lightningAddress: 'MSP does not find your Lightning address.'
};

/** After the render, and also for a field in a part that is folded. */
const focusField = (field: string): void => {
  window.requestAnimationFrame(() => {
    const element = document.getElementById(`start-${field}`);
    const details = element?.closest('details');
    if (details) details.open = true;
    element?.focus();
  });
};

/** The first page that still needs something: the songs, the artist, or the last page. */
const afterPlace = (entries: Music['entries']): string => (entries.length === 0 || entries.some(({ r, base }) => releaseProblems(r, base).length > 0) ? 'songs'
  : Object.keys(artistProblems(entries[0].r, entries[0].base)).length > 0 ? 'artist' : 'online');

const goTo = (to: string): void => { window.location.hash = to; };

function saveBlob(blob: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/**
 * "Add your songs" (/add): all the music of an artist, made from the files on their computer. The browser
 * holds it while they work, sends it to their own storage, and gives a ZIP: a copy that opens here again. No file
 * goes to MSP's server. Hidden for now: nothing links here.
 */
export function DropPage() {
  const { music, setMusic, loading, kept } = useMusic();
  const { last, cloud } = music;
  const [blank, setBlank] = useState(blankEntry);
  /** The version of the pretend download: any page opens, also with nothing filled in. */
  const [pretended, setPretended] = useState(false);
  const [reading, setReading] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const [hash, setHash] = useState(window.location.hash.slice(1));
  /** A support field that names something that does not exist. The artist may go on with it, but not unseen. */
  const [doubt, setDoubt] = useState<{ about: string; field: keyof typeof NOT_FOUND } | null>(null);
  const [asking, setAsking] = useState(false);
  /** A part of the page did not load. After an update of MSP, an open page asks for parts that are gone, and only a new load helps. */
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const onLost = () => setStale(true);
    window.addEventListener('vite:preloadError', onLost);
    return () => window.removeEventListener('vite:preloadError', onLost);
  }, []);
  const [over, setOver] = useState(false);
  /** More songs than the free address takes: the artist picks one. `to`: as in add(). */
  const [picking, setPicking] = useState<{ found: FoundFiles; to?: string } | null>(null);
  /** The question after a change is open. */
  const [confirming, setConfirming] = useState(false);
  /** The artist said yes to it: the page "Put it online" does all its steps by itself, one time. */
  const [auto, setAuto] = useState(false);
  /** What MSP says after a sign-out, until the next page. */
  const [left, setLeft] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const keepNotes = useRef(false);
  const latest = useRef(music);
  useEffect(() => { latest.current = music; }, [music]);

  const [name, guid] = hash.split('/');
  const real = music.entries.length > 0;
  const empty = ['artist', 'online', 'done', 'music'].includes(name) || guid === 'look';
  const entries = useMemo(() => (music.entries.length > 0 ? music.entries : empty ? [{ ...blank, r: { ...blank.r, site: music.site ?? '' } }] : []), [music.entries, music.site, empty, blank]);
  const unready = entries.find(({ r, base }) => problems(r, base).length > 0);
  const site = (entries[0] ? entries[0].r.site : music.site) ?? '';
  /** Only the storage that the artist connected: MSP sends the files itself. An old copy can name another place. */
  const wrongSite = !isDirect(site, cloud) || !!siteProblem(site, entries[0]?.base ?? NO_RELEASE);
  const look = !real || !!unready || !!wrongSite;
  const now = useMemo(() => (entries.length === 0 ? null : look ? lookCatalog(entries, wrongSite ? null : site, cloud) : takeCatalog({ entries, last, cloud })), [entries, last, cloud, look, wrongSite, site]);
  const taken = look ? pretended : sameContent(now, last);
  const free = isFreeAddress(site);
  const saved = useMemo(() => isSaved(music), [music]);
  // The dates of the download, not of this moment.
  const catalog = taken && !look ? last! : now;
  const first = !entries.some(({ base }) => isTaken(base));
  const allTold = taken && !look && catalog!.told !== 'no' && catalog!.releases.every(draft => draft.told.release !== 'no');

  /** Something is not online, or the apps do not know it, and MSP can do all of that itself. */
  const canUpdate = !look && !first && now !== null && !wrongSite && !allTold && !isOverFreeLimit(site, entries.reduce((sum, { r }) => sum + r.songs.length, 0));

  const shown = entries.find(({ base }) => base.releaseFeedGuid === guid) ?? (entries.length === 1 ? entries[0] : undefined);
  // The page in the address, but never one that still waits for another.
  const ask = (view: string): View => {
    if (view === 'place') return 'place';
    // The songs come after the place: it decides how many fit.
    if (entries.length === 0) return view === 'start' ? 'start' : !wrongSite ? 'songs' : view === 'songs' ? 'place' : 'start';
    if (view === 'songs' && shown) return 'songs';
    if (view === 'artist') return 'artist';
    if (view === 'done') return view;
    if (view === 'online') return allTold ? 'done' : 'online';
    return view === '' && first && shown ? 'songs' : 'music';
  };
  const view = ask(name);
  /** On the page of the storage: the artist said that Cloudflare is ready, or connected it before. */
  const ready = !wrongSite || guid === 'ready' || guid === 'back';
  /** They come back on a device that does not have their music: only the sign-in, and no question about a domain. */
  const back = view === 'place' && wrongSite && guid === 'back';
  const next = wrongSite ? '#place' : '#online';

  const set = useCallback((id: string, change: Partial<DropRelease>) => {
    setMusic(before => (before.entries.length > 0 ? { ...before, entries: changeRelease(before.entries, id, change) } : before));
    setBlank(before => changeRelease([before], id, change)[0]);
  }, [setMusic]);

  const setSite = (value: string) => {
    const one = latest.current.entries[0];
    if (one) set(one.base.releaseFeedGuid, { site: value });
    else setMusic(before => ({ ...before, site: value }));
  };

  /** `to`: the release that gets the songs. Without it they make a new one. */
  const take = (found: FoundFiles, to?: string) => {
    setPicking(null);
    if (to) {
      setMusic(before => ({ ...before, entries: before.entries.map(entry => (entry.base.releaseFeedGuid === to ? { ...entry, r: withFound(entry.r, found) } : entry)) }));
      setNotes(found.notes.length > 0 || found.songs.length > 0 || found.cover ? found.notes : ['MSP found no song and no picture there.']);
      return;
    }
    const entry = newEntry(latest.current, navigator.language);
    setMusic(before => ({ ...before, entries: [{ ...entry, r: withFound(entry.r, found) }, ...before.entries] }));
    setNotes(found.notes);
    keepNotes.current = true;
    goTo(`songs/${entry.base.releaseFeedGuid}`);
  };

  const replace = (given: Music) => {
    const have = latest.current;
    if (have.entries.length > 0 && !window.confirm('MSP has other music open here. Close it, and open this copy? What is not in a ZIP file is lost.')) return;
    setMusic(given);
    goTo('music');
  };

  /** `to`: the release that gets the songs. Without it they make a new one. */
  const add = async (from: Given[] | Promise<Given[]>, to?: string) => {
    setReading(n => n + 1);
    setNotes([]);
    try {
      let given = await from;
      given = [...given.filter(one => !isZip(one)), ...(await Promise.all(given.filter(isZip).map(one => unzip(one.file)))).flat()];
      const opened = await openMusic(given);
      if (opened) {
        if ('problem' in opened) setNotes([opened.problem]);
        else replace(opened.music);
      } else {
        const target = latest.current.entries.find(({ base }) => base.releaseFeedGuid === to);
        const found = await readFiles(given.map(({ file }) => file), target?.r.songs ?? []);
        const has = ({ file }: { file: { size: number } }) => (one: { file: { size: number } }) => one.file.size === file.size;
        const same = !target && found.songs.length > 0 && latest.current.entries.find(({ r }) => found.songs.every(song => r.songs.some(has(song))));
        const have = latest.current.entries.reduce((sum, { r }) => sum + r.songs.length, 0);
        const place = (latest.current.entries[0]?.r.site ?? latest.current.site) || '';
        const tooMany = found.songs.length > 0 && isOverFreeLimit(place, have + found.songs.length);
        if (same) {
          setNotes([`These songs are in “${releaseName(same.r)}” already.`]);
        } else if (tooMany && have > 0) {
          // The picture is still welcome.
          if (target) take({ ...found, songs: [] }, to);
          setNotes(['Your free address takes one song, and you have one. To test with another song, take this one out first.']);
        } else if (tooMany) {
          setPicking({ found, to: target && to });
        } else if (target) {
          take(found, to);
        } else if (found.songs.length === 0) {
          setNotes(found.notes.length > 0 ? found.notes : [found.cover ? 'MSP found a picture, but no song. Choose your songs and your art together.' : 'MSP found no song there.']);
        } else {
          take(found);
        }
      }
    } catch {
      setNotes(['MSP could not read these files. Choose them again.']);
    }
    setReading(n => n - 1);
  };
  const setPhoto = async (files: File[]) => {
    const read = await readPhoto(files);
    const one = latest.current.entries[0];
    setNotes('problem' in read ? [read.problem] : []);
    if ('photo' in read && one) set(one.base.releaseFeedGuid, { photo: read.photo });
  };
  const addFiles = (files: File[], to?: string) => add(files.map(file => ({ path: file.webkitRelativePath || file.name, file })), to);

  const download = async () => {
    if (look) setPretended(true);
    // With all the answers but no website yet, the ZIP is still a real copy.
    if (!real || unready) return;
    const { entries: these, last, cloud } = latest.current;
    if (these.reduce((sum, { r }) => r.songs.reduce((all, song) => all + song.file.size, sum + (r.cover?.file.size ?? 0)), these[0]?.r.photo?.file.size ?? 0) > MAX_ZIP_BYTES) throw new Error('too big for one ZIP');
    const taking = takeCatalog(latest.current);
    // With what the artist added to the feeds in the storage, when it answers.
    const keep = cloud ? await keepOnline(taking, last).catch(() => null) : null;
    const { blob, name: file } = await makeZip(these, taking, keep ? keptFiles(these, taking, keep) : undefined);
    saveBlob(blob, file);
  };
  /** After a sign-out: what is in the storage goes out of this browser. What is not there yet stays. */
  const leave = (why: string) => {
    const saved = isSaved(latest.current);
    const nothing = latest.current.entries.length === 0;
    setLeft(`${why} ${saved ? 'Your music is in your storage, and no longer in this browser. Sign in again to open it.' : nothing ? '' : 'Your changes are not online yet: they stay in this browser.'} Not your computer? Sign out on the Cloudflare website too.`);
    if (!saved && !nothing) return;
    setMusic(NO_MUSIC);
    keepNotes.current = window.location.hash.length > 1;
    goTo('');
  };
  const link = useStorage(loading ? null : entries[0]?.r.artist ?? '', why => goTo(why === 'open' ? 'place/back' : 'place/ready'), async ({ site: made }: Storage, known, why) => {
    const have = latest.current;
    const found = known ? await openFrom(made, have, question => window.confirm(question)) : 'keep';
    if (found !== 'keep' && 'music' in found && latest.current === have) {
      setMusic(found.music);
      goTo('music');
      return;
    }
    const know = (now: Music) => (found !== 'keep' && 'same' in found ? settle(letGo(now, found.same), found.same) : now);
    const same = found !== 'keep' && 'same' in found ? know(latest.current) : null;
    setMusic(know);
    if (found !== 'keep' && 'problem' in found) {
      setNotes([found.problem]);
      keepNotes.current = true;
    }
    setSite(made);
    setMusic(before => ({ ...before, cloud: made }));
    // The yes was for the storage that the music has. Another one is a move, which the artist looks at first.
    const moved = musicFolderUrl(made) !== musicFolderUrl(site);
    if (why === 'update' && !moved) setAuto(true);
    if (why === 'open' && found === 'keep' && have.entries.length === 0) {
      setNotes(['There is no music in your storage yet. Add your first songs here.']);
      keepNotes.current = true;
    }
    // Nothing to send: the artist came to look at the music, or to change it.
    goTo(why === 'update' ? 'online' : same && !moved && isSaved(same) ? 'music' : afterPlace(latest.current.entries));
  }, () => leave('MSP signed you out, because nobody used this page for 30 minutes.'));
  const signOut = async () => {
    heading.current?.focus({ preventScroll: true });
    leave(await link.signOut() ? 'You are signed out.' : 'You are signed out here. MSP could not reach your storage, so the key of this page ends by itself, within 12 hours.');
  };
  const send = async (onStart: (files: MusicFile[]) => void, onChange: (now: Sending) => void) => {
    // An artist with two accounts can sign in to the other one: its storage has another address.
    if (!link.storage || musicFolderUrl(link.storage.site) !== musicFolderUrl(site)) throw new SendError('connect');
    const { storage } = link;
    const music = latest.current;
    let taking = music.last;
    /** Looks at the storage before MSP writes there, so that nothing goes without a word. */
    const plan = async () => {
      const there = await readStored(storage.site);
      const others = notHere(there, music);
      if (others.length > 0 && !window.confirm(`Your storage has music that is not on this page: ${others.map(title => `“${title}”`).join(', ')}. If you go on, your artist page shows only the music of this page. To keep both, choose Cancel, and sign in again: MSP can then open the music of your storage.`)) return null;
      const fresh = await takeFresh(music);
      const keep = await keepOnline(fresh, there ?? music.last);
      if (keep.asks.length > 0 && !window.confirm(`You also changed something outside this page:\n\n${keep.asks.join('\n')}\n\nIf you go on, your storage gets these as they are on this page. All else that you added there stays. To change nothing, choose Cancel.`)) return null;
      taking = { ...fresh, wrote: keep.wrote };
      const files = keptFiles(music.entries, taking, keep);
      onStart(files);
      return files;
    };
    const planned = () => plan().catch(error => { throw error instanceof KeepError ? new SendError(error.why, error.message) : new SendError('upload'); });
    await link.during(() => keepAwake(() => sendMusic(planned, storage, onChange)));
    const sent = taking!;
    setMusic(before => letGo(settle(before, sent), sent));
    return sent;
  };
  const update = () => {
    setConfirming(false);
    if (link.storage || !link.client) {
      setAuto(link.storage !== null);
      goTo('online');
    } else {
      link.connect(free ? '' : new URL(site).hostname, 'update');
    }
  };
  const setTold = (about: Music['last'], told: Record<string, Told>) => {
    if (look) return goTo('done');
    setMusic(before => (before.last && sameContent(before.last, about) ? settle(before, withTold(before.last, told)) : before));
    // Another computer must know it too. When this does not arrive, MSP only tells the apps one time more.
    if (about && link.storage) void sendMusic(async () => [listFile(withTold(about, told))], link.storage, () => {}).catch(() => undefined);
  };

  const takeOut = (id: string) => {
    const entry = entries.find(({ base }) => base.releaseFeedGuid === id);
    if (!entry || !window.confirm(`Take “${releaseName(entry.r) || 'this release'}” out of your music? ${isTaken(entry.base) ? `It also goes off your artist page. Its files stay in your storage until you delete them there.${entry.base.told.release !== 'no' ? ' Until then, the music apps can still play it.' : ''}` : 'It is not in your storage yet.'}`)) return;
    // The place stays, also after the last song.
    setMusic(before => ({ ...before, site: entry.r.site, entries: before.entries.filter(({ base }) => base.releaseFeedGuid !== id) }));
    if (entries.length === 1) goTo('songs');
  };
  const forget = () => {
    if (!window.confirm(taken ? 'Take your music out of this browser? It stays in your storage. Sign in to Cloudflare to open it again.'
      : 'Take your music out of this browser? You changed something that is not in your storage yet. That is lost.')) return;
    void link.signOut();
    setMusic(NO_MUSIC);
    setNotes([]);
    goTo('');
  };

  useEffect(() => {
    const onHash = () => {
      // The browser leaves an empty "#" at the end of the address.
      if (window.location.href.endsWith('#')) window.history.replaceState(null, '', window.location.pathname + window.location.search);
      setHash(window.location.hash.slice(1));
      setPicking(null);
      // What MSP said about the files goes with them to their page.
      if (!keepNotes.current) {
        setNotes([]);
        setLeft('');
      }
      keepNotes.current = false;
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const unsafe = entries.length > 0 && (kept === 'no' || kept === 'saving') && !taken;
  useEffect(() => {
    if (!unsafe) return;
    const stop = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [unsafe]);

  const title = view === 'songs' && !shown ? 'Add your songs' : view === 'songs' && isTaken(shown!.base) ? releaseTitle(shown!.base) : back ? 'Sign in to open your music' : view === 'place' && !ready ? 'Do you have a Cloudflare account?' : view === 'place' && !wrongSite ? 'Your storage at Cloudflare' : view !== 'done' ? TITLES[view] : catalog!.releases.length === 1 ? `“${releaseName(entries[0].r)}” is online` : 'Your music is online';
  const page = `${view} ${view === 'songs' ? shown?.base.releaseFeedGuid : view === 'place' ? `${ready} ${back}` : ''}`;
  const seen = useRef(page);
  useEffect(() => {
    document.title = `${title} - MSP 2.0`;
    if (loading || seen.current === page) return;
    seen.current = page;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [title, page, loading]);

  const artist = view === 'artist' ? entries[0] : undefined;
  /** What this page asks about: does it exist? On the page of a release only what it has of its own. */
  const given = artist ? artist.r : view === 'songs' && shown ? { website: '', supportUrl: shown.r.ownSupportUrl ?? '', lightning: shown.r.ownLightning ?? '' } : null;
  const support = given ? `${given.website} ${given.supportUrl} ${given.lightning}` : '';
  const doubted = doubt && doubt.about === support ? doubt.field : null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (asking) return;
    // Enter in the field of the domain. Without storage there is no next page.
    if (view === 'place' && (link.domain.trim() || wrongSite)) {
      if (link.domain.trim()) link.connect();
      return;
    }
    if (given && !doubted) {
      const at = window.location.hash;
      setAsking(true);
      const lost = await missingSupport(given);
      setAsking(false);
      if (window.location.hash !== at) return;
      if (lost) {
        setDoubt({ about: support, field: lost });
        focusField(lost);
        return;
      }
    }
    if (view === 'songs' && shown && first) set(shown.base.releaseFeedGuid, sharedSupport(shown.r));
    if ((view === 'songs' || artist) && canUpdate) {
      setConfirming(true);
      return;
    }
    // Preview branch only: "Next" always goes on, also with nothing filled in.
    goTo(view === 'place' ? (real ? 'online' : wrongSite ? 'songs/look' : 'songs') : view === 'songs' || artist ? (real && !first ? 'music' : view === 'songs' ? 'artist' : real && wrongSite ? 'place' : 'online') : 'done');
  };

  const canDrop = view === 'start' || view === 'music' || view === 'songs' || view === 'artist';
  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(canDrop); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); if (canDrop && !loading) void (view === 'artist' ? droppedFiles(event.dataTransfer).then(given => setPhoto(given.map(({ file }) => file))) : add(droppedFiles(event.dataTransfer), view === 'songs' ? shown?.base.releaseFeedGuid : undefined)); }
  };
  // Only what is typed wrong. Nothing is asked for here.
  const errors: Record<string, string> = artist ? artistProblems(artist.r, artist.base) : view === 'songs' && shown ? ownSupportProblems(shown.r, shown.base) : {};
  delete errors.artist;
  const reload = <p className="start-note" role="alert">MSP has an update, or you are offline. Load this page again, then do this step again. {entries.length > 0 && kept !== 'no' && 'Your music stays. '}<button type="button" className="start-link" onClick={() => window.location.reload()}>Load this page again</button></p>;
  const message = stale ? reload : (
    <div role="status">
      {reading > 0 && <p className="drop-busy">Reading your files…</p>}
      {notes.map(note => <p key={note} className="start-note">{note}</p>)}
    </div>
  );
  /** A new tab has the music of this browser with no sign-in, which looks the same: "Sign out" stands there too, and takes the music out (Chad, 2026-12-28). */
  const canLeave = link.storage ? !link.sending : saved && kept !== 'other';
  const step = STEPS.findIndex(one => one.view === view);
  // Part of the page, not a bar across it (Chad, 2026-12-27). The first page has it large, above the headline.
  const big = view === 'start' && !loading && kept !== 'other';
  const brand = (
    <header className={big ? 'drop-brand drop-brand-big' : 'drop-brand'}>
      <img src={mspLogo} alt="" width={big ? 88 : 44} height={big ? 88 : 44} />
      <span>Music Side Project</span>
      {(canLeave || (entries.length > 0 && !first)) && (
        <span className="drop-brand-links">
          {entries.length > 0 && view !== 'music' && !first && <a href="#music">Your music</a>}
          {canLeave && <button type="button" className="start-link" onClick={() => void signOut()}>Sign out</button>}
        </span>
      )}
    </header>
  );

  return (
    <div className="start-page" {...(kept === 'other' ? {} : drop)}>
      {/* Not on the site's own domain: there it only confuses (Chad, 2026-12-28). */}
      {window.location.hostname !== 'hostmyownmusic.com' && (
        <p className="drop-preview"><strong>Preview.</strong> MSP sends your songs only to your own Cloudflare storage, when you connect it. It tells the music apps only for the test on hostmyownmusic.com. Every page opens, also with empty fields:{' '}
          <span className="drop-pages">{PAGES.map(one => <a key={one.hash} href={`#${one.hash}`} aria-current={(view === 'place' ? one.hash === (guid === 'ready' || guid === 'back' ? `place/${guid}` : 'place') : one.hash.split('/')[0] === view) ? 'page' : undefined}>{one.name}</a>)}<a href="/start/r2">Cloudflare guide</a></span></p>
      )}
      {loading ? <main className="start-main">{brand}<p className="drop-busy" role="status">Opening your music…</p></main> : kept === 'other' ? (
        <main className="start-main">
          {brand}
          <h1>Your music is open in another tab</h1>
          <p className="start-lead">Go on there, or here. Nothing is lost.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Go on in this tab</button>
        </main>
      ) : (
        <main className={view === 'start' ? 'drop-main' : 'start-main'}>
          {!big && brand}
          <div role="status">{left && <p className="start-note">{left}</p>}</div>
          {first && step >= 0 && !back && (
            <ol className="start-steps drop-steps" aria-label="Steps">
              {STEPS.map((one, i) => (
                <li key={one.view} className={i < step ? 'start-step-done' : i === step ? 'start-step-now' : undefined} aria-current={i === step ? 'step' : undefined}><span>{i + 1}. {one.name}</span></li>
              ))}
            </ol>
          )}
          {stale && view !== 'start' && view !== 'music' && view !== 'songs' && reload}
          {entries.length > 0 && kept === 'no' && <p className="start-note" role="alert">This browser cannot keep your music. Leave this page open until you have the ZIP file.</p>}
          <div className={view === 'start' ? 'drop-two drop-first' : undefined}>
            <form className={over && (shown || artist) ? 'drop-over' : undefined} onSubmit={event => void submit(event)} noValidate>
              {big && brand}
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {view === 'start' && <StartView message={message} />}
              {view === 'songs' && !shown && !picking && <AddView over={over} oneSong={free} site={site} message={message} add={files => void addFiles(files)} />}
              {picking && <PickSong songs={picking.found.songs} pick={id => take(withOne(picking.found, id), picking.to)} cancel={() => setPicking(null)} />}
              {view === 'music' && message}
              {view === 'music' && <MusicStep entries={entries} now={catalog} oneSong={free} saved={taken} next={next} update={canUpdate ? () => setConfirming(true) : undefined} add={files => void addFiles(files)} takeOut={takeOut} forget={canLeave || link.storage ? undefined : forget} />}
              {view === 'songs' && shown && message}
              {view === 'songs' && shown && (
                <SongsStep key={shown.base.releaseFeedGuid} r={shown.r} oneSong={free} known={isTaken(shown.base)} first={first} set={change => set(shown.base.releaseFeedGuid, change)} errors={errors} add={files => void addFiles(files, shown.base.releaseFeedGuid)} />
              )}
              {artist && message}
              {artist && <ArtistStep r={artist.r} set={change => set(artist.base.releaseFeedGuid, change)} errors={errors} setPhoto={files => void setPhoto(files)} apart={entries.filter(({ r }) => hasOwnSupport(r)).map(({ r }) => releaseName(r))} />}
              {view === 'place' && (
                <PlaceStep link={link} ready={ready} back={back} address={wrongSite ? '' : site} kept={music.entries.length > 0 ? kept : 'yes'} />
              )}
              {view === 'online' && catalog && <OnlineStep catalog={catalog} taken={taken} look={look} download={download} link={link} kept={kept === 'yes'} auto={auto} onAuto={() => setAuto(false)} send={send} setTold={setTold} />}
              {view === 'done' && catalog && <DoneStep catalog={allTold ? catalog : { ...catalog, told: 'yes', releases: catalog.releases.map(draft => ({ ...draft, told: { release: 'yes', artist: 'yes' } })) }} download={download} checkAgain={() => setMusic(before => (before.last ? settle(before, { ...before.last, told: 'no', releases: before.last.releases.map(draft => ({ ...draft, told: { release: 'no', artist: 'no' } })) }) : before))} />}
              {doubted && <p className="start-error" role="alert">{NOT_FOUND[doubted]} Correct it, or press “{first ? 'Next' : 'Done'}” again to go on with it.</p>}
              {view !== 'start' && view !== 'music' && !picking && (
                <div className="start-nav">
                  {(view !== 'place' || !first || entries.length === 0) && <a className="btn btn-secondary" href={view === 'done' || !first || entries.length > 1 ? '#music' : view === 'online' ? '#artist' : artist ? (real ? '#songs' : '#songs/look') : view === 'songs' || (view === 'place' && ready && wrongSite && !back) ? '#place' : '#start'}>{view === 'done' ? 'See all my music' : 'Back'}</a>}
                  {((view === 'songs' && shown) || artist || (view === 'place' && !wrongSite && !link.busy) || view === 'online') && <button type="submit" className="btn btn-primary" disabled={asking}>{asking ? 'MSP checks your links…' : (view === 'songs' || artist) && !first ? 'Done' : 'Next'}</button>}
                </div>
              )}
            </form>
            {view === 'start' && <StartAlbum />}
          </div>
          {view === 'start' && <StartMore />}
          {confirming && canUpdate && (
            <UpdateDialog signedIn={link.storage !== null} wait={link.storage === null && kept !== 'yes'} yes={update} no={() => { setConfirming(false); goTo('music'); }}
              changed={catalog!.releases.filter(({ told, releaseFeedGuid: id }) => told.release === 'no' && entries.some(({ base }) => base.releaseFeedGuid === id && isTaken(base))).map(releaseTitle)}
              page={artistChanged(catalog!, last)}
              added={entries.filter(({ base }) => !isTaken(base)).map(({ r }) => releaseName(r))} />
          )}
        </main>
      )}
    </div>
  );
}
