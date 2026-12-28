// Preview branch only: every page opens with empty fields, so that the layouts can be looked at.
import { takeCatalog, type Catalog, type Entry } from '../../utils/dropCatalog';
import { emptyRelease } from '../../utils/dropRelease';
import { createStartDraft } from '../../utils/startFeeds';

export const PAGES = [
  { hash: 'start', name: 'Start' }, { hash: 'place', name: 'Cloudflare?' }, { hash: 'place/ready', name: 'Connect it' }, { hash: 'place/back', name: 'Come back' }, { hash: 'songs/look', name: 'Your songs' }, { hash: 'artist', name: 'Your artist page' },
  { hash: 'online', name: 'Put it online' }, { hash: 'done', name: 'The end' }, { hash: 'music', name: 'Your music' }
];

/** One song with nothing filled in. It is never stored. */
export function blankEntry(): Entry {
  const base = createStartDraft('en');
  return { base, r: { ...emptyRelease(base), songs: [{ id: base.songs[0].guid, title: '', guessed: false, explicit: false, seconds: 0, file: new File([], 'song.mp3'), url: '' }] } };
}

/** What a download would hold, with example words where something is missing. */
export function lookCatalog(entries: Entry[], site: string | null, cloud?: string): Catalog {
  // The pages show the way with a domain, also before there is one.
  const place = site ?? 'https://music.yourband.com';
  const filled = entries.map(({ base, r }) => ({
    base,
    r: {
      ...r, artist: r.artist.trim() || 'Your name', title: r.title.trim() || 'Your album', site: place,
      website: '', supportUrl: '', lightning: '',
      songs: (r.songs.length > 0 ? r.songs : blankEntry().r.songs).map(song => ({ ...song, title: song.title.trim() || 'Your song' }))
    }
  }));
  const catalog = takeCatalog({ entries: filled, last: null, cloud: site ? cloud : place });
  return { ...catalog, releases: catalog.releases.map(draft => ({ ...draft, coverUrl: draft.coverUrl || `${draft.folderUrl}/${draft.releaseFile.replace(/\.xml$/, '')}/art.jpg` })) };
}
