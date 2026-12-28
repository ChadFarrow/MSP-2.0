import type { Entry } from '../../utils/dropCatalog';
import { isAlbum, releaseName } from '../../utils/dropRelease';
import { SupportBadges } from './SupportBadges';
import { plural } from './words';

/** The artist page as a music app could show it. */
export function ArtistView({ entries }: { entries: Entry[] }) {
  const { r } = entries[0];
  const face = r.photo ?? r.cover;
  return (
    <div className="drop-app drop-app-page">
      <div className="drop-app-top">
        <div className="drop-app-cover">{face ? <img src={face.url} alt={r.photo ? 'Your photo' : 'The art of your newest release'} /> : <span className="drop-no-cover">No photo yet</span>}</div>
        <div className="drop-app-words">
          <p className={`drop-app-title${r.artist.trim() ? '' : ' drop-dim'}`}>{r.artist.trim() || 'Your name'}</p>
          <p className="drop-app-count">{plural(entries.length, 'release')}</p>
          <SupportBadges r={r} />
        </div>
      </div>
      <p className="drop-app-about">{r.artistText.trim() || `Music by ${r.artist.trim() || 'your name'}`}</p>
      <ul className="drop-app-songs">
        {entries.map(({ base, r: one }) => (
          <li key={base.releaseFeedGuid}>
            {one.cover ? <img className="drop-app-mini" src={one.cover.url} alt="" /> : <span className="drop-app-mini" />}
            <span className="drop-song-title">{releaseName(one) || 'No title yet'}</span>
            <span className="drop-time">{isAlbum(one) ? 'Album' : 'Song'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
