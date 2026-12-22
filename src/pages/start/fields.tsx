import { useState, type ReactNode } from 'react';
import type { StartDraft } from '../../utils/startFeeds';
import { isWebAddress } from '../../utils/startFeeds';
import { normalizeFeedUrl } from '../../utils/urlValidation';
import { ARTWORK_MAX_PX, ARTWORK_MIN_PX } from '../../utils/artworkSize';
import { useSettled } from './useSettled';

export interface StepProps {
  draft: StartDraft;
  /** Change answers. The function form reads the draft of that moment, for an answer that arrives late. */
  update: (change: Partial<StartDraft> | ((draft: StartDraft) => Partial<StartDraft>)) => void;
  /** What is wrong, by field. Empty until the artist tries to go on. */
  errors: Record<string, string>;
  /** Show what is missing on this page. True when nothing is. */
  attempt: () => boolean;
}

/** The red star of the editor. Hidden from screen readers, which hear "required" from the field itself. */
export const RequiredMark = () => <span className="start-required" aria-hidden="true"> *</span>;

/** What the star means, on the first pages that have one. */
export const RequiredHint = () => <p className="start-hint">Fill in each field with a red star<RequiredMark />.</p>;

interface TextFieldProps {
  /** The name of the answer, as in stepProblems(). */
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  placeholder?: string;
  multiline?: boolean;
  kind?: 'text' | 'url' | 'email' | 'numeric';
}

export function TextField({ name, label, value, onChange, error, hint, optional, placeholder, multiline, kind = 'text' }: TextFieldProps) {
  const id = `start-${name}`;
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const shared = {
    id, value, placeholder,
    'aria-required': !optional,
    'aria-invalid': !!error,
    'aria-describedby': described
  };
  return (
    <div className="start-field">
      <label htmlFor={id} className="start-label">{label}{optional ? <span className="start-optional"> (optional)</span> : <RequiredMark />}</label>
      {hint && <p id={`${id}-hint`} className="start-hint">{hint}</p>}
      {multiline
        ? <textarea {...shared} className="form-textarea" rows={3} onChange={e => onChange(e.target.value)} />
        : (
          <input
            {...shared}
            className="form-input"
            type="text"
            inputMode={kind}
            autoCapitalize={kind === 'text' ? undefined : 'off'}
            spellCheck={kind === 'text' ? undefined : false}
            onChange={e => onChange(e.target.value)}
            // Not at each letter: a space typed in the middle would vanish and make another address.
            onBlur={kind === 'url' ? e => onChange(normalizeFeedUrl(e.target.value)) : undefined}
          />
        )}
      {error && <p id={`${id}-error`} className="start-error">{error}</p>}
    </div>
  );
}

/** Under a song or picture that did not load: how to find out why. */
export function LoadTrouble({ url, what }: { url: string; what: 'song' | 'picture' }) {
  // The browser refuses http:// media on the https site, which says nothing about the file.
  if (window.location.protocol === 'https:' && /^http:\/\//i.test(url)) {
    return <p className="start-note">This address starts with http://, so MSP cannot open it here. Use https:// if your website has it.</p>;
  }
  return (
    <p className="start-note">
      No {what} loaded from this address. <a href={url} target="_blank" rel="noopener noreferrer">Open the address in a new tab</a>.
      {what === 'song' ? ' If the song does not start there,' : ' If you do not see only the picture there,'} copy the address of the file itself.
    </p>
  );
}

/** Shows the picture at an address, and says what music apps will not like about it. */
export function PicturePreview({ url: typed, alt, cover = false }: { url: string; alt: string; cover?: boolean }) {
  const url = useSettled(normalizeFeedUrl(typed));
  const [seen, setSeen] = useState<{ url: string; width: number; height: number } | null>(null);
  if (!isWebAddress(url)) return null;
  const size = seen?.url === url ? seen : null;
  const broken = size?.width === 0;
  let note = '';
  if (cover && !broken && size && size.width !== size.height) note = `This picture is ${size.width} by ${size.height} pixels. Apps cut a picture that is not square.`;
  else if (cover && !broken && size && (size.width < ARTWORK_MIN_PX || size.width > ARTWORK_MAX_PX)) {
    note = `This picture is ${size.width} by ${size.height} pixels. Apps want ${ARTWORK_MIN_PX} to ${ARTWORK_MAX_PX}.`;
  }
  return (
    <div className="start-preview" aria-live="polite">
      {!broken && (
        <img
          key={url}
          src={url}
          alt={alt}
          className="start-picture"
          referrerPolicy="no-referrer"
          onLoad={e => setSeen({ url, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setSeen({ url, width: 0, height: 0 })}
        />
      )}
      {note && <p className="start-note">{note}</p>}
      {broken && <LoadTrouble url={url} what="picture" />}
    </div>
  );
}
