import { useEffect, useRef, useState } from 'react';
import { isAlbum, releaseName, type DropRelease } from '../../utils/dropRelease';
import { clock, plural } from './words';

/** The release as a music app could show it. The songs play from the artist's computer. */
export function AlbumView({ r }: { r: DropRelease }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  /** Only for a narrow screen, where the album stands above the form. */
  const [open, setOpen] = useState(false);
  const current = r.songs.find(song => song.id === now);
  const url = current?.url;

  useEffect(() => {
    if (url && audio.current) void audio.current.play().catch(() => setPlaying(false));
  }, [url]);

  const start = (id: string) => { setTime(0); setNow(id); };
  const toggle = (id: string) => {
    const player = audio.current;
    if (id !== now || !player) start(id);
    else if (player.paused) void player.play().catch(() => setPlaying(false));
    else player.pause();
  };
  const ended = () => {
    const next = r.songs[r.songs.findIndex(song => song.id === now) + 1];
    if (next) start(next.id);
    else setPlaying(false);
  };

  return (
    <div className={`drop-app${open ? ' drop-app-open' : ''}`}>
      <div className="drop-app-top">
        <div className="drop-app-cover">{r.cover ? <img src={r.cover.url} alt="The art" /> : <span className="drop-no-cover">No art yet</span>}</div>
        <div className="drop-app-words">
          <p className={`drop-app-title${releaseName(r) ? '' : ' drop-dim'}`}>{releaseName(r) || 'Your title'}</p>
          <p className={`drop-app-artist${r.artist.trim() ? '' : ' drop-dim'}`}>{r.artist.trim() || 'Your name'}</p>
          <p className="drop-app-count">{isAlbum(r) ? `Album, ${plural(r.songs.length, 'song')}` : 'Song'}, {clock(r.songs.reduce((sum, song) => sum + song.seconds, 0))}</p>
          {(r.supportUrl.trim() || r.lightning.trim()) && (
            <div className="drop-app-pay">
              {r.supportUrl.trim() && <p className="drop-app-support">♥ Support</p>}
              {r.lightning.trim() && <p className="drop-app-support drop-app-boost"><svg viewBox="0 0 10 16" width="9" height="14" aria-hidden="true"><path fill="currentColor" d="M6.5 0 0 9h4l-1 7 7-10H5.6z" /></svg> Boost</p>}
            </div>
          )}
        </div>
      </div>
      {r.about.trim() && <p className="drop-app-about">{r.about.trim()}</p>}
      <button type="button" className="btn btn-secondary drop-app-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the songs' : 'Play the songs'}</button>
      <ol className="drop-app-songs">
        {r.songs.map((song, i) => {
          const isNow = song.id === now;
          return (
            <li key={song.id} className={isNow ? 'drop-now' : undefined}>
              <button type="button" className="drop-play" onClick={() => toggle(song.id)} aria-label={`${isNow && playing ? 'Pause' : 'Play'}: ${song.title || `song ${i + 1}`}`}>
                {isNow && playing ? '❚❚' : '▶'}
              </button>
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
      <audio ref={audio} src={url} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={ended} onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
    </div>
  );
}
