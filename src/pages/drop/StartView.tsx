import { Fragment, type ReactNode } from 'react';
import { emptyRelease, type DropRelease } from '../../utils/dropRelease';
import { createStartDraft } from '../../utils/startFeeds';
import { AlbumView } from './AlbumView';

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
  songs: SONGS.map(([file, title, seconds]) => ({ id: file, title, guessed: false, explicit: false, seconds, file: { name: `${file}.mp3`, size: 0, at: `${PLACE}/${file}.mp3` }, url: `${PLACE}/${file}.mp3` }))
};

/** Chad's own list, by hand: apps that do music well and read the Podcast Index. Only he adds or removes one. Alphabetical. */
const APPS = [
  ['Boost Me Buddy', 'https://www.boostmebuddy.com'], ['Fountain', 'https://fountain.fm'], ['OnlyBoosts', 'https://onlyboosts.social'],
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
        ))} find your music through the <a href="https://podcastindex.org" target="_blank" rel="noopener noreferrer">Podcast Index</a>, and play it from your own storage. Listeners can support you directly in these apps.
      </p>
      <p><a className="btn btn-primary drop-begin" href="#place">Start</a></p>
      <p>Did you add music here before? <a href="#place/back">Sign in to open it</a></p>
      {message}
    </>
  );
}

/** Beside it: what the artist gets. It plays. */
export const StartAlbum = () => (
  <aside aria-label="Example">
    <AlbumView r={SAMPLE} />
    <p className="drop-example">An example of an album in a music app</p>
  </aside>
);

/** Below both: the way. One song or a domain is a choice for later, and a ZIP copy opens on the page for the songs: not here (Chad, 2026-12-28). */
export const StartMore = () => (
  <ol className="drop-three">
    <li><h2>Set up Cloudflare</h2><p><strong>You need a Cloudflare account.</strong> It is free, and it holds your music. You can upload one song for free to test it. To upload more music, buy a domain at Cloudflare, usually for $10 to $15 a year. A guide with pictures shows you each step.</p></li>
    <li><h2>Add your songs</h2><p>Choose your MP3 files and your art. MSP fills in the titles, the order and the art from your files, and you correct what is wrong. Listeners can support you in more than one way: add a link to your PayPal, Patreon, Ko-fi or shop, a Lightning address, or both.</p></li>
    <li><h2>Put it online</h2><p>MSP sends your music to your own storage, and also sends it to the Podcast Index, where the music apps find it. You get a link for your fans. Come back at any time to change your music or to add more.</p></li>
  </ol>
);
