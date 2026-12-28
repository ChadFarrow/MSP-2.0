import { Fragment, type ReactNode } from 'react';
import { emptyRelease, type DropRelease } from '../../utils/dropRelease';
import { createStartDraft } from '../../utils/startFeeds';
import { AlbumView } from './AlbumView';
import { usePlayer } from './usePlayer';

/**
 * A real album, by the choice of Chad (2026-12-28): it plays from his own storage at Cloudflare, as the music of an
 * artist will. It must stay there. The songs load when somebody plays them.
 */
const PLACE = 'https://music.hostmyownmusic.com/music/demos';
const SONGS = [['01-just-jammin', 'just jammin', 170], ['02-bum-bumdop', 'bum bumdop', 81], ['03-jonny-jams', 'jonny jams', 66], ['04-this-time-around', 'this time around', 177]] as const;
const SAMPLE: DropRelease = {
  ...emptyRelease(createStartDraft('en')), artist: 'The Doerfels', title: 'Demos',
  // Only for the two buttons in the picture.
  supportUrl: 'https://example.com', lightning: 'name@example.com',
  cover: { id: 'sample', file: new Blob(), url: `${PLACE}/art-de23d082.png`, width: 1024, height: 1024, fromSong: false },
  songs: SONGS.map(([file, title, seconds]) => ({ id: file, title, guessed: false, explicit: false, seconds, file: new File([], `${file}.mp3`), url: `${PLACE}/${file}.mp3` }))
};

/** Chad's own list, by hand: apps that do music well and read the Podcast Index. Only he adds or removes one. Alphabetical. */
const APPS = [
  ['Boost Me Bitch', 'https://www.boostmebitch.com'], ['Fountain', 'https://fountain.fm'], ['OnlyBoosts', 'https://onlyboosts.social'],
  ['Podtunes', 'https://podtunes.app'], ['StableKraft', 'https://stablekraft.app'], ['V4V Music', 'https://v4vmusic.com']
] as const;

/** The first screen: what this is, and the way in. */
export function StartView({ message }: { message: ReactNode }) {
  return (
    <>
      <p className="start-lead">
        Apps such as {APPS.map(([name, url], i) => (
          <Fragment key={name}>
            {i > 0 && (i === APPS.length - 1 ? ' and ' : ', ')}
            <a href={url} target="_blank" rel="noopener noreferrer">{name}</a>
          </Fragment>
        ))} play songs from your own storage. Listeners can support you there directly.
      </p>
      <p><a className="btn btn-primary drop-begin" href="#place">Start</a></p>
      {message}
    </>
  );
}

/** Beside it: what the artist gets. It plays. */
export function StartAlbum() {
  const player = usePlayer(SAMPLE.songs, '');
  return (
    <aside aria-label="Example">
      <AlbumView r={SAMPLE} player={player} />
      <p className="drop-example">An example of an album in a music app</p>
    </aside>
  );
}

/** Below both: the way. One song or a domain is a choice for later, and a ZIP copy opens on the page for the songs: not here (Chad, 2026-12-28). */
export const StartMore = () => (
  <ol className="drop-three">
    <li><h2>Set up Cloudflare</h2><p><strong>You need a Cloudflare account.</strong> It is free, and it holds your music.</p></li>
    <li><h2>Add your songs</h2><p>MSP fills in the titles, the order and the art from your files.</p></li>
    <li><h2>Put it online</h2><p>MSP sends your music to your storage. The music apps then find it through the Podcast Index.</p></li>
  </ol>
);
