import { useEffect, useRef } from 'react';
import type { DropSong } from '../../utils/dropRelease';
import { clock } from './words';

/** The free address takes one song, and the artist gave more: which one? Nothing has to be taken out later. */
export function PickSong({ songs, pick, cancel }: { songs: DropSong[]; pick: (id: string) => void; cancel: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <section className="start-card drop-again drop-pick" aria-labelledby="drop-pick">
      <h2 id="drop-pick" ref={heading} tabIndex={-1}>Which song do you want to test with?</h2>
      <p>You gave {songs.length} songs, and the free address takes one. The others stay on your computer as they are.</p>
      <ul className="drop-list">
        {songs.map(song => (
          <li key={song.id}>
            <span className="drop-list-main">{song.title}</span>
            <span className="drop-time">{clock(song.seconds)}</span>
            <button type="button" className="btn btn-secondary" aria-label={`Use this one: ${song.title}`} onClick={() => pick(song.id)}>Use this one</button>
          </li>
        ))}
      </ul>
      <button type="button" className="start-link" onClick={cancel}>Choose other files</button>
    </section>
  );
}
