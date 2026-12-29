import { ARTWORK_MAX_PX, ARTWORK_MIN_PX } from '../../utils/artworkSize';
import { squareCover } from '../../utils/dropFiles';
import type { DropCover } from '../../utils/dropRelease';

/** Under a picture: what the apps will not like about it. */
export function PictureNote({ picture, set }: { picture: DropCover | null; set: (picture: DropCover) => void }) {
  if (!picture) return null;
  const { width, height } = picture;
  if (width !== height) return <p className="start-note">This picture is {width} by {height} pixels. Apps want a square one.{' '}
      <button type="button" className="start-link" onClick={() => void squareCover(picture).then(square => { if (square) set(square); }, () => {})}>Crop it square for me</button></p>;
  if (width >= ARTWORK_MIN_PX && width <= ARTWORK_MAX_PX) return null;
  return (
    <p className="start-note">
      {picture.fromSong ? 'MSP found this art inside your song. It' : 'This picture'} is {width} pixels wide. It works, but apps want {ARTWORK_MIN_PX} to {ARTWORK_MAX_PX}.
    </p>
  );
}
