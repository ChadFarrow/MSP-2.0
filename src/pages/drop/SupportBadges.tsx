import { supportOf, type DropRelease } from '../../utils/dropRelease';

/** In a preview: what a music app shows when the artist takes support. */
export function SupportBadges({ r }: { r: DropRelease }) {
  const { supportUrl, lightning } = supportOf(r);
  if (!supportUrl.trim() && !lightning.trim()) return null;
  return (
    <div className="drop-app-pay">
      {supportUrl.trim() && <p className="drop-app-support">♥ Support</p>}
      {lightning.trim() && <p className="drop-app-support drop-app-boost"><svg viewBox="0 0 10 16" width="9" height="14" aria-hidden="true"><path fill="currentColor" d="M6.5 0 0 9h4l-1 7 7-10H5.6z" /></svg> Boost</p>}
    </div>
  );
}
