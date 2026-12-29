import { ConnectCard } from './ConnectCard';
import type { Kept } from './useMusic';
import type { StorageLink } from './useStorage';

interface PlaceStepProps {
  link: StorageLink;
  /** The artist said that Cloudflare is ready, or connected it before. */
  ready: boolean;
  /** They only come back to music that they added before. */
  back: boolean;
  /** The address of the artist's own storage at Cloudflare, or ''. */
  address: string;
  /** Does this browser keep the music? */
  kept: Kept;
}

/**
 * The first question, because the place decides how many songs fit (Chad, 2026-12-25).
 * Only Cloudflare for now: who has it signs in, and who does not goes through the guide first (Chad, 2026-12-27).
 * The other places, and the check of a website, were here until 373ea7e.
 */
export function PlaceStep({ link, ready, back, address, kept }: PlaceStepProps) {
  if (ready) return <ConnectCard link={link} kept={kept} back={back} address={address} />;
  return (
    <>
      <p className="start-lead">You need one, also to test one song. It holds your music, and it is how you sign in here. It is like your own Google Drive, but music apps can play from it.</p>
      <div className="drop-ask">
        <section className="start-card">
          <h2>Yes, I have one</h2>
          <p>R2, its storage, is turned on. Now you only sign in. If you have a domain there, you type it.</p>
          <a className="btn btn-primary" href="#place/ready">Connect it</a>
        </section>
        <section className="start-card">
          <h2>No, or it is not ready yet</h2>
          <p>MSP shows you each step, with pictures. You do this only once. Then you come back here.</p>
          <a className="btn btn-primary" href="/start/r2">Set it up</a>
        </section>
      </div>
      <p className="start-hint">The first 10 GB are free. That is room for about 800 songs.</p>
    </>
  );
}
