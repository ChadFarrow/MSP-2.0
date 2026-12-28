import { useEffect, useState, type ComponentProps } from 'react';
import type { DropSong } from '../../utils/dropRelease';

export interface Player {
  current: DropSong | undefined;
  playing: boolean;
  time: number;
  /** Plays this song, or pauses it. */
  toggle: (id: string) => void;
  /** For the one <audio> of the page, in AlbumView. */
  audio: ComponentProps<'audio'>;
}

/** One player for the preview and the list of songs, so that never two songs play. `of`: the release; another one starts silent. */
export function usePlayer(songs: DropSong[], of: string): Player {
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const [now, setNow] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [seen, setSeen] = useState(of);
  if (seen !== of) {
    setSeen(of);
    setNow(null);
    setPlaying(false);
    setTime(0);
  }
  const current = songs.find(song => song.id === now);
  const url = current?.url;

  useEffect(() => {
    if (url && element) void element.play().catch(() => setPlaying(false));
  }, [url, element]);

  const start = (id: string) => { setTime(0); setNow(id); };
  const toggle = (id: string) => {
    if (id !== now || !element) start(id);
    else if (element.paused) void element.play().catch(() => setPlaying(false));
    else element.pause();
  };
  const ended = () => {
    const next = songs[songs.findIndex(song => song.id === now) + 1];
    if (next) start(next.id);
    else setPlaying(false);
  };
  return {
    current, playing: playing && !!current, time, toggle,
    audio: { ref: setElement, src: url, onPlay: () => setPlaying(true), onPause: () => setPlaying(false), onEnded: ended, onTimeUpdate: e => setTime(e.currentTarget.currentTime) }
  };
}
