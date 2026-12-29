import { useState } from 'react';
import { isAlbum, releaseName, type DropRelease } from '../../utils/dropRelease';
import { PlayButton } from './PlayButton';
import { SupportBadges } from './SupportBadges';
import { usePlayer } from './usePlayer';
import { clock, plural } from './words';

/** The release as a music app could show it. On the first page, as an example. */
export function AlbumView({ r }: { r: DropRelease }) {
  const player = usePlayer(r.songs);
  const { current, time } = player;
  /** Only for a narrow screen, where the album stands above the form. */
  const [open, setOpen] = useState(false);

  return (
    <div className={`drop-app${open ? ' drop-app-open' : ''}`}>
      <div className="drop-app-top">
        <div className="drop-app-cover">{r.cover ? <img src={r.cover.url} alt="The art" /> : <span className="drop-no-cover">No art yet</span>}</div>
        <div className="drop-app-words">
          <p className={`drop-app-title${releaseName(r) ? '' : ' drop-dim'}`}>{releaseName(r) || 'Your title'}</p>
          <p className={`drop-app-artist${r.artist.trim() ? '' : ' drop-dim'}`}>{r.artist.trim() || 'Your name'}</p>
          <p className="drop-app-count">{isAlbum(r) ? `Album, ${plural(r.songs.length, 'song')}` : 'Song'}, {clock(r.songs.reduce((sum, song) => sum + song.seconds, 0))}</p>
          <SupportBadges r={r} />
        </div>
      </div>
      {r.about.trim() && <p className="drop-app-about">{r.about.trim()}</p>}
      <button type="button" className="btn btn-secondary drop-app-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the songs' : 'Play the songs'}</button>
      <ol className="drop-app-songs">
        {r.songs.map((song, i) => {
          const isNow = song.id === current?.id;
          return (
            <li key={song.id} className={isNow ? 'drop-now' : undefined}>
              <PlayButton song={song} no={i + 1} player={player} />
              <span className="drop-song-title">{song.title || 'No title'}{song.explicit && <span className="drop-explicit" title="Explicit lyrics">E</span>}</span>
              <span className="drop-time">{clock(song.seconds)}</span>
            </li>
          );
        })}
      </ol>
      <div className="drop-player">
        <span>{current ? current.title || 'No title' : 'Press ▶ to play a song'}</span>
        <progress aria-label="Position in the song" max={current?.seconds || 1} value={current ? Math.min(time, current.seconds) : 0} />
      </div>
      {current && <audio key={current.id} {...player.audio} />}
    </div>
  );
}
