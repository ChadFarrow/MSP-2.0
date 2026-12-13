// Connect a bucket (first time, or on a new computer) and unlock a saved key.
// Both live in the "My storage" window (StorageModal.tsx), not in the album form.
//
// One form for every S3-compatible host, in two steps. Step 1 is a list of
// host cards (name, price, the one limit to know). Step 2 is the form for the
// picked host: its preset (bucketProviders.ts) gives the hints, the setup
// steps, the address rules and the signing details. The form has three
// numbered parts, in the order the artist meets the values at the host: the
// bucket's two addresses, the key, and whether to keep the key in this browser.
// "Change host" goes back to the cards and only hides the form, so a pasted
// key stays (Cloudflare shows a secret only once).
//
// The Access Key ID, the secret and the passphrase are uncontrolled inputs:
// their values never enter React state, and React never mirrors them into a
// `value` attribute that a CSS selector could read. They are read from the
// form on submit and the form is reset afterwards.
import { Fragment, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { BUCKET_CORS_JSON, BUCKET_CORS_POLICY, GCS_CORS_JSON, isValidBucketName, parsePublicBaseUrl, parseS3ApiUrl } from '../../utils/bucketHost';
import type { BucketTarget } from '../../utils/bucketHost';
import { BUCKET_PROVIDERS, providerById } from '../../utils/bucketProviders';
import type { BucketProvider, ProviderId } from '../../utils/bucketProviders';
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
const HOSTS_GUIDE = 'https://github.com/ChadFarrow/MSP-2.0/blob/master/docs/hosting/s3-compatible-hosts.md';
const CLI_CORS_JSON = JSON.stringify({ CORSRules: BUCKET_CORS_POLICY }, null, 2);

function field(form: HTMLFormElement, name: string): string {
  const element = form.elements.namedItem(name);
  return element instanceof HTMLInputElement ? element.value : '';
}

/** Preset text: **word** is bold. Nothing else is markup, so a preset can not inject HTML. */
function rich(text: string): ReactNode {
  return text.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-small"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false));
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function CorsHelp({ provider, endpoint, bucket, region }: { provider: BucketProvider; endpoint: string | null; bucket: string | null; region: string | null }) {
  const command =
    provider.cors === 'gcs'
      ? `gcloud storage buckets update gs://${bucket ?? '<bucket>'} --cors-file=msp-cors.json`
      : `aws s3api put-bucket-cors --bucket ${bucket ?? '<bucket>'} --cors-configuration file://msp-cors.json --endpoint-url ${endpoint ?? '<S3 address>'} --region ${region ?? '<region>'}`;
  const file = provider.cors === 'gcs' ? GCS_CORS_JSON : CLI_CORS_JSON;
  return (
    <details className="bucket-details">
      <summary>Before you connect: set up the bucket</summary>
      <ol className="bucket-steps">
        {provider.setupSteps.map((step, i) => (
          <li key={i}>
            {rich(step)}
            {i === provider.setupSteps.length - 1 && provider.cors === 'json' && (
              <>
                {' '}It lets any site read your files and lets MSP upload with your key; a write without your key is still refused.
                <pre className="bucket-cors">{BUCKET_CORS_JSON}</pre>
                <CopyButton text={BUCKET_CORS_JSON} label="Copy the policy" />
              </>
            )}
            {i === provider.setupSteps.length - 1 && (provider.cors === 'cli' || provider.cors === 'gcs') && (
              <>
                {' '}{provider.cors === 'gcs' ? 'With the gcloud CLI' : 'With the AWS CLI'}: save this as <code className="bucket-code">msp-cors.json</code>,
                <pre className="bucket-cors">{file}</pre>
                <CopyButton text={file} label="Copy the file" />
                <span className="bucket-hint">then run, signed in with a key or account that may change the bucket:</span>
                <pre className="bucket-cors">{command}</pre>
                <CopyButton text={command} label="Copy the command" />
              </>
            )}
          </li>
        ))}
        <li>{rich(provider.keySteps)}</li>
      </ol>
      <p className="bucket-note">
        More on {provider.name}: <a href={provider.guide} target="_blank" rel="noopener noreferrer">its guide</a>.
        {' '}Every host MSP knows, with prices: <a href={HOSTS_GUIDE} target="_blank" rel="noopener noreferrer">storage hosts for MSP</a>.
      </p>
    </details>
  );
}

export function BucketConnect({
  newDeviceHint,
  onConnected,
  onTyped,
}: {
  newDeviceHint: boolean;
  onConnected: (notice: string | null) => void;
  /** Called on any input in the form (the key fields are uncontrolled, so the parent can not see them). */
  onTyped?: () => void;
}) {
  const [providerId, setProviderId] = useState<ProviderId>('r2');
  // Step 1 (the host cards) until the artist picks one.
  const [picked, setPicked] = useState(false);
  // The host on screen at the last edit of a key field; null while both key fields are empty.
  // A key kept across "Change host" then gets a note: a key works only at the host that made
  // it. Any edit at the new host (a paste of its key) ties the key to that host.
  const [keyHost, setKeyHost] = useState<ProviderId | null>(null);
  const [s3Url, setS3Url] = useState('');
  const [bucketName, setBucketName] = useState('');
  const [regionInput, setRegionInput] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [customAcl, setCustomAcl] = useState(false);
  // Off by default: the key then lives in memory only and no passphrase is asked.
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const provider = providerById(providerId);
  const pickedTitle = useRef<HTMLParagraphElement>(null);
  const cards = useRef(new Map<ProviderId, HTMLButtonElement>());
  // Where the focus goes after a step change; null on the first render.
  const focusNext = useRef<'form' | 'cards' | null>(null);
  useEffect(() => {
    const to = focusNext.current;
    focusNext.current = null;
    if (to === 'form') pickedTitle.current?.focus();
    if (to === 'cards') cards.current.get(providerId)?.focus();
  }, [picked, providerId]);

  const pickHost = (next: BucketProvider) => {
    if (next.id !== providerId) {
      setProviderId(next.id);
      setRegionInput(next.regionHint ?? '');
    }
    setError(null);
    setPicked(true);
    focusNext.current = 'form';
  };
  const onKeyInput = (event: FormEvent<HTMLInputElement>) => {
    const form = event.currentTarget.form;
    const typed = !!form && !!(field(form, 'bucket-key-id') || field(form, 'bucket-secret'));
    setKeyHost(typed ? providerId : null);
  };
  const changeHost = () => {
    setError(null);
    setPicked(false);
    focusNext.current = 'cards';
  };

  const parsedEndpoint = s3Url.trim() ? parseS3ApiUrl(s3Url, provider, ALLOW_LOCAL) : null;
  const endpointOk = parsedEndpoint?.ok === true ? parsedEndpoint : null;
  const needsBucketField = endpointOk !== null && endpointOk.bucket === null;
  const needsRegionField = endpointOk === null ? provider.defaultRegion === null : endpointOk.region === null && provider.defaultRegion === null;
  const bucketNow = endpointOk?.bucket ?? (bucketName.trim() || null);
  const regionNow = endpointOk?.region ?? provider.defaultRegion ?? (regionInput.trim() || null);
  const suggestedPublic =
    endpointOk && bucketNow && regionNow && provider.suggestPublicUrl
      ? provider.suggestPublicUrl({ endpoint: endpointOk.endpoint, bucket: bucketNow, region: regionNow })
      : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setError(null);

    const endpoint = parseS3ApiUrl(s3Url, provider, ALLOW_LOCAL);
    if (!endpoint.ok) return setError(endpoint.error);
    const bucket = endpoint.bucket ?? bucketName.trim();
    if (!isValidBucketName(bucket, provider.addressing)) return setError('Type the bucket name: 3 to 63 lowercase letters, numbers and hyphens.');
    const region = endpoint.region ?? provider.defaultRegion ?? regionInput.trim();
    if (!/^[a-z0-9-]{2,32}$/.test(region)) return setError('Type the region of the bucket, such as us-east-1. Your host shows it next to the S3 address.');
    const publicBase = parsePublicBaseUrl(publicUrl, provider, ALLOW_LOCAL);
    if (!publicBase.ok) return setError(publicBase.error);

    const accessKeyId = field(form, 'bucket-key-id').trim();
    const secretAccessKey = field(form, 'bucket-secret').trim();
    if (!accessKeyId || !secretAccessKey) return setError('Paste both the Access Key ID and the Secret Access Key.');
    const passphrase = field(form, 'bucket-passphrase');
    if (remember) {
      if (passphrase.length < MIN_PASSPHRASE_LENGTH) return setError(`Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`);
      if (passphrase !== field(form, 'bucket-passphrase-2')) return setError('The two passphrases are not the same.');
    }

    const base: BucketTarget = {
      provider: provider.id,
      endpoint: endpoint.endpoint,
      bucket,
      region,
      publicBaseUrl: publicBase.baseUrl,
      addressing: provider.addressing,
      publicAcl: provider.id === 'custom' ? customAcl : provider.publicAcl,
    };
    let step: 'check' | 'save' = 'check';
    try {
      setBusy('Testing the key: MSP writes a small test file to the bucket and reads it back…');
      const check = await checkConnection({ target: base, credentials: { accessKeyId, secretKey: await importS3Secret(secretAccessKey) } });
      if (!check.ok) return setError(check.message);
      const target: BucketTarget = { ...base, conditionalWrites: check.conditionalWrites };
      step = 'save';
      if (remember) {
        setBusy('Locking the key with your passphrase…');
        const sealed = await sealSecret({ accessKeyId, secretAccessKey }, passphrase, sealContext(target));
        await saveStoredBucket({ id: 'default', target, sealed, savedAt: new Date().toISOString() });
      }
      await startSession(target, { accessKeyId, secretAccessKey }, remember);
      form.reset();
      const notices = [
        check.etagVisible ? null : 'The bucket does not show the ETag header, so MSP will ask before each feed update. Add "ETag" to ExposeHeaders in the CORS policy to stop that.',
        check.conditionalWrites
          ? null
          : 'This host does not support safe replace (If-Match), so MSP reads the feed just before each update instead. Do not update the same feed from two places at once.',
      ].filter(Boolean);
      onConnected(notices.length ? notices.join(' ') : null);
    } catch {
      setError(
        step === 'save'
          ? 'MSP could not save the key in this browser. Check that the browser allows site storage, or clear "Remember this key".'
          : 'MSP could not test the key. Check the Secret Access Key (paste it again), then try once more.'
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <form className="bucket-form" onSubmit={submit} onInput={onTyped} autoComplete="off" noValidate>
      {newDeviceHint && (
        <p className="bucket-message bucket-warning" role="note">
          This album's files look like they are in a storage bucket, but this browser has no key for it. MSP keeps your key only in the browser where you added
          it, never on its server. Paste the key again below, or make a new one at your storage host.
        </p>
      )}
      <p className="bucket-intro">
        Connect your own storage bucket here once. Then each album's songs, art and feed upload from the album editor, in "Upload to my own storage".
      </p>

      {!picked && (
        <div className="bucket-hosts">
          <p className="bucket-part-title" id="bucket-host-title">Where is your bucket?</p>
          <p className="bucket-hint">Pick your storage host. MSP then shows the fields for that host.</p>
          <ul className="bucket-host-list" aria-labelledby="bucket-host-title">
            {BUCKET_PROVIDERS.map(p => (
              <li key={p.id}>
                <button
                  type="button"
                  className="bucket-host-card"
                  data-provider={p.id}
                  ref={el => {
                    if (el) cards.current.set(p.id, el);
                    else cards.current.delete(p.id);
                  }}
                  onClick={() => pickHost(p)}
                >
                  <span className="bucket-host-text">
                    <span className="bucket-host-name">
                      {p.name}
                      {p.suggested && <span className="bucket-host-badge">Suggested: free to start</span>}
                    </span>
                    <span className="bucket-host-line">{p.cost}</span>
                    {p.caveat && <span className="bucket-host-line">{p.caveat}</span>}
                  </span>
                  <span className="bucket-host-arrow" aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Hidden, not unmounted, in step 1: the uncontrolled key fields keep what was pasted. */}
      <div className="bucket-connect-fields" hidden={!picked}>
        <div className="bucket-host-picked">
          <p className="bucket-host-picked-title" ref={pickedTitle} tabIndex={-1}>
            Your host: <strong>{provider.name}</strong>
          </p>
          <button type="button" className="btn btn-secondary btn-small" onClick={changeHost}>Change host</button>
          <span className="bucket-hint">
            {provider.cost}
            {provider.caveat ? ` ${provider.caveat}` : ''}
            {provider.suggested && (
              <>
                {' '}No account yet? <a href={provider.guide} target="_blank" rel="noopener noreferrer">Start here</a>.
              </>
            )}
          </span>
        </div>

        <CorsHelp provider={provider} endpoint={endpointOk?.endpoint ?? null} bucket={bucketNow} region={regionNow} />

        <fieldset className="bucket-part">
          <legend className="bucket-part-title">1. Your bucket's addresses</legend>
          <p className="bucket-hint">
            {rich(provider.addressesWhere ?? 'Your host shows both for the bucket. The line under each field says where.')}
          </p>
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-s3-url">S3 address (where MSP uploads)</label>
            <input
              id="bucket-s3-url"
              className="form-input"
              inputMode="url"
              placeholder={provider.endpointExample}
              value={s3Url}
              onChange={e => setS3Url(e.target.value)}
              spellCheck={false}
            />
            <span className="bucket-hint">{provider.endpointWhere}</span>
          </div>
          {needsBucketField && (
            <div className="form-group">
              <label className="form-label" htmlFor="bucket-name">Bucket name</label>
              <input id="bucket-name" className="form-input" value={bucketName} onChange={e => setBucketName(e.target.value)} spellCheck={false} />
            </div>
          )}
          {needsRegionField && (
            <div className="form-group">
              <label className="form-label" htmlFor="bucket-region">Region</label>
              <input id="bucket-region" className="form-input" placeholder="us-east-1" value={regionInput} onChange={e => setRegionInput(e.target.value)} spellCheck={false} />
              <span className="bucket-hint">The region your host names for the bucket. Some hosts use "auto" or "us-east-1" for every bucket.</span>
            </div>
          )}
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-public-url">Public address (where listeners get the files)</label>
            <input
              id="bucket-public-url"
              className="form-input"
              inputMode="url"
              placeholder={provider.publicExample}
              value={publicUrl}
              onChange={e => setPublicUrl(e.target.value)}
              spellCheck={false}
            />
            <span className="bucket-hint">{provider.publicWhere}</span>
            {suggestedPublic && publicUrl.trim() !== suggestedPublic && (
              <span className="bucket-hint">
                For this bucket it is usually <code className="bucket-code">{suggestedPublic}</code>{' '}
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setPublicUrl(suggestedPublic)}>Use it</button>
              </span>
            )}
          </div>
          {provider.id === 'custom' && (
            <label className="bucket-check">
              <input type="checkbox" checked={customAcl} onChange={e => setCustomAcl(e.target.checked)} />
              My host makes files public one by one: send a public-read ACL with each upload
            </label>
          )}
        </fieldset>

        <fieldset className="bucket-part">
          <legend className="bucket-part-title">2. Your key</legend>
          <p className="bucket-hint">
            {rich(provider.keyWhere ?? 'The two values your host showed when you made the key. "Before you connect" above says how to make one for this bucket only.')}
          </p>
          {keyHost && keyHost !== providerId && (
            <p className="bucket-message bucket-warning" role="note">
              These fields still hold the key you pasted for {providerById(keyHost).name}. A key works only at the host that made it: paste
              the key from {provider.name} here.
            </p>
          )}
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-key-id">Access Key ID</label>
            <input id="bucket-key-id" name="bucket-key-id" className="form-input" autoComplete="off" spellCheck={false} data-lpignore="true" onInput={onKeyInput} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="bucket-secret">Secret Access Key</label>
            <input id="bucket-secret" name="bucket-secret" type="password" className="form-input" autoComplete="off" spellCheck={false} data-lpignore="true" onInput={onKeyInput} />
          </div>
        </fieldset>

        <fieldset className="bucket-part">
          <legend className="bucket-part-title">3. Keep the key in this browser?</legend>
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
                You type it once each visit. MSP can not recover it: if you forget it, make a new key at your storage host and connect again.
              </span>
            </div>
          ) : (
            <span className="bucket-hint">MSP keeps the key only until you close or reload this page, or for 15 minutes without an upload. Then you paste it again.</span>
          )}
        </fieldset>

        {error && <p className="bucket-message bucket-error" role="alert">{error}</p>}
        {busy && <p className="bucket-message" role="status">{busy}</p>}
        <div className="bucket-actions">
          <button type="submit" className="btn btn-primary" disabled={!!busy}>Test and connect</button>
        </div>
      </div>
      <p className="bucket-note">
        Your key goes only to your bucket's S3 address, in requests this browser signs. MSP's server never sees it. A script running in this page while the key
        is unlocked could use it, so give MSP a key for this one bucket only.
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
