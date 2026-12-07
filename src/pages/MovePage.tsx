import { useEffect, useRef, useState } from 'react';
import { describeImportError } from '../utils/feedInspect';
import { albumStorage } from '../utils/storage';
import { draftHasContent, findMoveHost, getMoveHost, moveSearchRows, type MoveSearchRow, type PiSearchFeed } from '../utils/moveTour';
import { fetchFeedFromUrl, isPublisherFeed, isVideoFeed, parseRssFeed } from '../utils/xmlParser';
import './move.css';

// The 192px logo in public/, never assets/msp-logo.png (1.8 MB, see CLAUDE.md).
const mspLogo = '/msp-logo-192.png';

type SearchState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; rows: MoveSearchRow[] }
  | { kind: 'error'; message: string };

/**
 * The move tour, step 1 of the live design: search for the album that you want to move.
 * Design: docs/superpowers/specs/2026-12-06-move-tour-design.md. Not gated yet: the Nostr
 * admin gate is added before this page can merge (PR stays a draft until then).
 */
/** The feed that the artist picked, fetched and ready to import. */
export interface MovePick {
  xml: string;
  url: string;
  /** The host the feed is leaving, found from its address once (moveTour.ts), or null when self-hosted. */
  hostId: string | null;
}

export function MovePage({ onLoad }: { onLoad: (pick: MovePick) => void }) {
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<number | null>(null);
  const [pickError, setPickError] = useState('');
  const [search, setSearch] = useState<SearchState>({ kind: 'idle' });

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setSearch({ kind: 'idle' });
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearch({ kind: 'loading' });
      try {
        const response = await fetch(`/api/pisearch?q=${encodeURIComponent(text)}`, { signal: controller.signal });
        if (!response.ok) throw new Error('The search did not work. Try again.');
        const body = (await response.json()) as { feeds?: PiSearchFeed[] };
        setSearch({ kind: 'done', rows: moveSearchRows(body.feeds ?? []) });
      } catch (err) {
        if (controller.signal.aborted) return;
        setSearch({ kind: 'error', message: err instanceof Error ? err.message : 'The search did not work. Try again.' });
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  /** Fetch a feed, and hand it to the app to import. `rowId` is the search row, or -1 for ?feed=. */
  const loadFeed = async (url: string, rowId: number, askBeforeReplacing = true) => {
    setPickError('');
    setPicking(rowId);
    try {
      const xml = await fetchFeedFromUrl(url);
      if (isPublisherFeed(xml)) {
        setPickError('This is a publisher feed. The tour does not cover publisher feeds yet.');
        return;
      }
      if (isVideoFeed(xml)) {
        setPickError('This is a video feed. The tour only moves music: albums, EPs and singles.');
        return;
      }
      let medium: string | undefined;
      try {
        medium = parseRssFeed(xml).medium;
      } catch (err) {
        throw new Error(describeImportError(xml, err));
      }
      if (medium !== 'music') {
        setPickError(`This feed has medium "${medium}". The tour only moves music: albums, EPs and singles.`);
        return;
      }
      if (askBeforeReplacing && draftHasContent(albumStorage.load()) && !window.confirm('This replaces the feed that is saved in this browser. Continue?')) return;
      // `?host=<id>` forces the host. For a demo or a test with a feed that is not on the host's own address.
      const forced = getMoveHost(new URLSearchParams(window.location.search).get('host'));
      onLoad({ xml, url, hostId: forced?.id ?? findMoveHost(url)?.id ?? null });
    } catch (err) {
      setPickError(err instanceof Error ? err.message : 'Could not load this feed. Try again.');
    } finally {
      setPicking(null);
    }
  };

  const pick = (row: MoveSearchRow) => {
    if (row.onMsp && !window.confirm('MSP already hosts this release. Moving it again makes a second feed with the same GUID. Continue?')) return;
    void loadFeed(row.url, row.id);
  };

  // /move shows the search. /move?feed=<address> loads that feed at once, through the same guarded
  // loader, and asks before it replaces a saved draft. Only http(s) addresses.
  const autoLoadDone = useRef(false);
  useEffect(() => {
    if (autoLoadDone.current) return;
    autoLoadDone.current = true;
    const fromLink = new URLSearchParams(window.location.search).get('feed')?.trim();
    if (!fromLink) return;
    if (!/^https?:\/\//i.test(fromLink)) {
      setPickError('The feed address must start with https://');
      return;
    }
    void loadFeed(fromLink, -1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="move-page">
      <header className="move-header">
        <img src={mspLogo} alt="" className="move-logo" width={40} height={40} />
        <h1>Move your release</h1>
      </header>

      <main className="move-main">
        <p className="move-lead">
          Find the album, EP or single that you want to move to MSP. Each result shows where it is hosted now.
        </p>

        <label className="move-label" htmlFor="move-search">Search for your album, EP or single</label>
        <input
          id="move-search"
          className="form-input move-input"
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="Album, EP or single title"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />

        <div className="move-results" aria-live="polite">
          {search.kind === 'loading' && <p className="move-status">Searching…</p>}
          {picking === -1 && <p className="move-status">Loading feed…</p>}
          {pickError && <p className="move-status move-error" role="alert">{pickError}</p>}
          {search.kind === 'error' && <p className="move-status move-error">{search.message}</p>}
          {search.kind === 'done' && search.rows.length === 0 && (
            <p className="move-status">Nothing found. Try another word from the title.</p>
          )}
          {search.kind === 'done' && search.rows.length > 0 && (
            <ul className="move-list">
              {search.rows.map(row => (
                <li key={row.id}>
                  <button type="button" className="move-row" disabled={picking !== null} onClick={() => pick(row)}>
                    {row.image
                      ? <img src={row.image} alt="" className="move-cover" width={56} height={56} loading="lazy" />
                      : <span className="move-cover move-cover-empty" aria-hidden="true" />}
                    <span className="move-row-text">
                      <span className="move-row-title">{row.title}</span>
                      <span className="move-row-meta">
                        <span className="move-host">{row.host}</span>
                        {row.onMsp && <span className="move-badge">Already on MSP</span>}
                        {picking === row.id && <span className="move-host">Loading…</span>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
    </div>
  );
}
