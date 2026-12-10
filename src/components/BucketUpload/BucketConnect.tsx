// Connect a bucket (first time, or on a new computer) and unlock a saved key.
//
// The Access Key ID, the secret and the passphrase are uncontrolled inputs:
// their values never enter React state, and React never mirrors them into a
// `value` attribute that a CSS selector could read. They are read from the
// form on submit and the form is reset afterwards.
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { BUCKET_CORS_JSON, isValidBucketName, parsePublicBaseUrl, parseS3ApiUrl } from '../../utils/bucketHost';
import type { BucketTarget } from '../../utils/bucketHost';
import { checkConnection } from '../../utils/bucketUpload';
import { importS3Secret } from '../../utils/s3Sign';
import {
  deleteStoredBucket,
  MIN_PASSPHRASE_LENGTH,
  openSecret,
  saveStoredBucket,
  sealContext,
  sealSecret,
  startSession,
  WrongPassphraseError,
} from '../../utils/bucketKeys';
import type { StoredBucket } from '../../utils/bucketKeys';

// A development build also accepts the local S3 server the tests use.
const ALLOW_LOCAL = import.meta.env.DEV;
const R2_GUIDE = 'https://github.com/ChadFarrow/MSP-2.0/blob/master/docs/hosting/cloudflare-r2.md';

function field(form: HTMLFormElement, name: string): string {
  const element = form.elements.namedItem(name);
  return element instanceof HTMLInputElement ? element.value : '';
}

export function CorsHelp() {
  const [copied, setCopied] = useState(false);
  return (
    <details className="bucket-details">
      <summary>Before you connect: set up the bucket</summary>
      <ol className="bucket-steps">
        <li>
          In Cloudflare, open <strong>R2</strong>, make a bucket, and turn on its public address: <strong>Settings → Public Development URL</strong> for a test,
          or <strong>Custom Domains</strong> for a release.
        </li>
        <li>
          In the bucket's <strong>Settings → CORS Policy</strong>, select <strong>Add CORS policy</strong> (or Edit), open the <strong>JSON</strong> tab, and
          replace what is there with this policy. It lets any site read your files and lets MSP upload with your key; a write without your key is still refused.
          <pre className="bucket-cors">{BUCKET_CORS_JSON}</pre>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              navigator.clipboard.writeText(BUCKET_CORS_JSON).then(() => setCopied(true), () => setCopied(false));
            }}
          >
            {copied ? 'Copied' : 'Copy the policy'}
          </button>
        </li>
        <li>
          Make a key for this bucket only: <strong>R2 → Overview → API Tokens: Manage → Create Account API token</strong>. Permission{' '}
          <strong>Object Read &amp; Write</strong>, and under the bucket choice select only this bucket. Copy the <strong>Access Key ID</strong> and the{' '}
          <strong>Secret Access Key</strong>: Cloudflare shows the secret once.
        </li>
      </ol>
      <p className="bucket-note">
        The full guide, with every click: <a href={R2_GUIDE} target="_blank" rel="noopener noreferrer">Host your MSP feed on Cloudflare R2</a>.
      </p>
    </details>
  );
}

export function BucketConnect({ newDeviceHint, onConnected }: { newDeviceHint: boolean; onConnected: (notice: string | null) => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [s3Url, setS3Url] = useState('');
  const [bucketName, setBucketName] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedEndpoint = s3Url.trim() ? parseS3ApiUrl(s3Url, ALLOW_LOCAL) : null;
  const needsBucketField = parsedEndpoint?.ok === true && parsedEndpoint.bucket === null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setError(null);

    const endpoint = parseS3ApiUrl(s3Url, ALLOW_LOCAL);
    if (!endpoint.ok) return setError(endpoint.error);
    const bucket = endpoint.bucket ?? bucketName.trim();
    if (!isValidBucketName(bucket)) return setError('Type the bucket name: 3 to 63 lowercase letters, numbers and hyphens.');
    const publicBase = parsePublicBaseUrl(publicUrl, ALLOW_LOCAL);
    if (!publicBase.ok) return setError(publicBase.error);

    const accessKeyId = field(form, 'bucket-key-id').trim();
    const secretAccessKey = field(form, 'bucket-secret').trim();
    if (!accessKeyId || !secretAccessKey) return setError('Paste both the Access Key ID and the Secret Access Key.');
    const passphrase = field(form, 'bucket-passphrase');
    if (remember) {
      if (passphrase.length < MIN_PASSPHRASE_LENGTH) return setError(`Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`);
      if (passphrase !== field(form, 'bucket-passphrase-2')) return setError('The two passphrases are not the same.');
    }

    const target: BucketTarget = { provider: 'r2', endpoint: endpoint.endpoint, bucket, region: 'auto', publicBaseUrl: publicBase.baseUrl };
    try {
      setBusy('Testing the key: MSP writes a small test file to the bucket and reads it back…');
      const check = await checkConnection({ target, credentials: { accessKeyId, secretKey: await importS3Secret(secretAccessKey) } });
      if (!check.ok) return setError(check.message);
      if (remember) {
        setBusy('Locking the key with your passphrase…');
        const sealed = await sealSecret({ accessKeyId, secretAccessKey }, passphrase, sealContext(target));
        await saveStoredBucket({ id: 'default', target, sealed, savedAt: new Date().toISOString() });
      }
      await startSession(target, { accessKeyId, secretAccessKey }, remember);
      form.reset();
      onConnected(
        check.etagVisible
          ? null
          : 'The bucket does not show the ETag header, so MSP will ask before each feed update. Add "ETag" to ExposeHeaders in the CORS policy to stop that.'
      );
    } catch {
      setError('MSP could not save the key in this browser. Check that the browser allows site storage, or clear "Remember this key".');
    } finally {
      setBusy(null);
    }
  };

  return (
    <form ref={formRef} className="bucket-form" onSubmit={submit} autoComplete="off" noValidate>
      {newDeviceHint && (
        <p className="bucket-message bucket-warning" role="note">
          This album's files look like they are in an R2 bucket, but this browser has no key for it. MSP keeps your key only in the browser where you added it,
          never on its server. Paste the key again below, or make a new one in Cloudflare.
        </p>
      )}
      <p className="bucket-intro">
        Put your songs and art in your own Cloudflare R2 bucket from this page. MSP fills in every address, file size and length, then puts the feed next to them.
      </p>
      <CorsHelp />

      <div className="form-group">
        <label className="form-label" htmlFor="bucket-s3-url">S3 API address</label>
        <input
          id="bucket-s3-url"
          className="form-input"
          inputMode="url"
          placeholder="https://<account id>.r2.cloudflarestorage.com/<bucket>"
          value={s3Url}
          onChange={e => setS3Url(e.target.value)}
          spellCheck={false}
        />
        <span className="bucket-hint">In Cloudflare: your bucket → Settings → S3 API.</span>
      </div>
      {needsBucketField && (
        <div className="form-group">
          <label className="form-label" htmlFor="bucket-name">Bucket name</label>
          <input id="bucket-name" className="form-input" value={bucketName} onChange={e => setBucketName(e.target.value)} spellCheck={false} />
        </div>
      )}
      <div className="form-group">
        <label className="form-label" htmlFor="bucket-public-url">Public address</label>
        <input
          id="bucket-public-url"
          className="form-input"
          inputMode="url"
          placeholder="https://pub-….r2.dev or https://music.example.com"
          value={publicUrl}
          onChange={e => setPublicUrl(e.target.value)}
          spellCheck={false}
        />
        <span className="bucket-hint">The Public Development URL (r2.dev) for a test, or your custom domain for a release.</span>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="bucket-key-id">Access Key ID</label>
        <input id="bucket-key-id" name="bucket-key-id" className="form-input" autoComplete="off" spellCheck={false} data-lpignore="true" />
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="bucket-secret">Secret Access Key</label>
        <input id="bucket-secret" name="bucket-secret" type="password" className="form-input" autoComplete="off" spellCheck={false} data-lpignore="true" />
      </div>

      <label className="bucket-check">
        <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
        Remember this key in this browser, locked with a passphrase
      </label>
      {remember ? (
        <div className="bucket-pass-row">
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-passphrase">Passphrase</label>
            <input id="bucket-passphrase" name="bucket-passphrase" type="password" className="form-input" autoComplete="new-password" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-passphrase-2">Passphrase again</label>
            <input id="bucket-passphrase-2" name="bucket-passphrase-2" type="password" className="form-input" autoComplete="new-password" />
          </div>
          <span className="bucket-hint">
            You type it once each visit. MSP can not recover it: if you forget it, make a new key in Cloudflare and connect again.
          </span>
        </div>
      ) : (
        <span className="bucket-hint">MSP keeps the key only until you close or reload this page.</span>
      )}

      {error && <p className="bucket-message bucket-error" role="alert">{error}</p>}
      {busy && <p className="bucket-message" role="status">{busy}</p>}
      <div className="bucket-actions">
        <button type="submit" className="btn btn-primary" disabled={!!busy}>Test and connect</button>
      </div>
      <p className="bucket-note">
        Your key goes only to your bucket's S3 API address, in requests this browser signs. MSP's server never sees it. A script running in this page while the
        key is unlocked could use it, so give MSP a key for this one bucket only.
      </p>
    </form>
  );
}

export function BucketUnlock({ stored, onForgotten }: { stored: StoredBucket; onForgotten: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setError(null);
    setBusy(true);
    try {
      const secret = await openSecret(stored.sealed, field(form, 'bucket-unlock'), sealContext(stored.target));
      await startSession(stored.target, secret, true);
      form.reset();
    } catch (e) {
      setError(e instanceof WrongPassphraseError ? e.message : 'MSP could not open the saved key.');
    } finally {
      setBusy(false);
    }
  };

  const forget = async () => {
    if (!window.confirm('Forget the saved key in this browser? Your files and feeds in the bucket stay. To upload again, you paste a key again.')) return;
    await deleteStoredBucket();
    onForgotten();
  };

  return (
    <form className="bucket-form" onSubmit={submit} autoComplete="off">
      <p className="bucket-intro">
        Your key for the bucket <strong>{stored.target.bucket}</strong> is saved in this browser, locked. Type your passphrase to use it.
      </p>
      <div className="bucket-unlock-row">
        <div className="form-group">
          <label className="form-label" htmlFor="bucket-unlock">Passphrase</label>
          <input id="bucket-unlock" name="bucket-unlock" type="password" className="form-input" autoComplete="current-password" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock'}</button>
      </div>
      {error && <p className="bucket-message bucket-error" role="alert">{error}</p>}
      <div className="bucket-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={forget}>Forget this key</button>
      </div>
    </form>
  );
}
