import { useRef } from 'react';

interface FileButtonProps {
  id?: string;
  label: string;
  accept: string;
  multiple?: boolean;
  /** Choose one folder, with everything in it. */
  folder?: boolean;
  primary?: boolean;
  onFiles: (files: File[]) => void;
}

export function FileButton({ id, label, accept, multiple = false, folder = false, primary = false, onFiles }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" id={id} className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`} onClick={() => input.current?.click()}>{label}</button>
      <input ref={input} type="file" accept={accept || undefined} multiple={multiple} {...(folder ? { webkitdirectory: '' } : {})} hidden
        onChange={e => {
          const files = [...(e.target.files ?? [])];
          // The same file again must also be a change.
          e.target.value = '';
          if (files.length > 0) onFiles(files);
        }} />
    </>
  );
}
