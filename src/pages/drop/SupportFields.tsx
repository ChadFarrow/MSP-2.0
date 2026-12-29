import { TextField } from '../start/fields';
import { SupportNote } from './SupportNote';

interface SupportFieldsProps {
  supportUrl: string;
  lightning: string;
  set: (change: { supportUrl?: string; lightning?: string }) => void;
  errors: Record<string, string>;
}

/** On the artist page, and on the page of a release. */
export function SupportFields({ supportUrl, lightning, set, errors }: SupportFieldsProps) {
  return (
    <>
      <TextField name="supportUrl" label="A support link" optional kind="url" placeholder="https://" hint="Patreon, PayPal, Ko-fi, or your shop."
        value={supportUrl} error={errors.supportUrl} onChange={value => set({ supportUrl: value })} />
      {!errors.supportUrl && <SupportNote kind="url" value={supportUrl} />}
      <TextField name="lightningAddress" label="A Lightning address" optional kind="email" value={lightning} error={errors.lightningAddress}
        hint="For small payments inside the music apps. It looks like an email address: name@wallet.com. You get 98%; MSP and the Podcast Index get 1% each. No wallet? Leave it empty, and add it later."
        onChange={value => set({ lightning: value })} />
      {!errors.lightningAddress && <SupportNote kind="address" value={lightning} />}
    </>
  );
}
