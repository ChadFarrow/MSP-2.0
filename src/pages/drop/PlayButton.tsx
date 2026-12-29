import type { DropSong } from '../../utils/dropRelease';
import type { Player } from './usePlayer';

export function PlayButton({ song, no, player: { current, playing, toggle } }: { song: DropSong; no: number; player: Player }) {
  const on = playing && current?.id === song.id;
  return (
    <button type="button" className="drop-play" onClick={() => toggle(song.id)} aria-label={`${on ? 'Pause' : 'Play'}: ${song.title || `song ${no}`}`}>
      {on ? '❚❚' : '▶'}
    </button>
  );
}
