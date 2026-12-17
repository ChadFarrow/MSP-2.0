// The File hosts page of "Studio's way" (docs/studio-parity.md): each file
// host with its files and its folder layout, adding a host, entering an S3
// key for this tab, and a change of a host's folder or public address (a move,
// reviewed before it runs).
import { useMemo, useRef, useState } from 'react';
import { useFeed } from '../../store/feedStore';
import { BUCKET_PROVIDERS, providerById } from '../../utils/bucketProviders';
import type { ProviderId } from '../../utils/bucketProviders';
import { parseS3ApiUrl } from '../../utils/bucketHost';
import { importS3Secret } from '../../utils/s3Sign';
import { checkAddresses } from '../../utils/studio/addressCheck';
import type { AddressResult } from '../../utils/studio/addressCheck';
import { rewriteAddresses } from '../../utils/studio/feedOutput';
import {
  addressTargets,
  feedUrlOf,
  newHostId,
  normalizeFolder,
  objectKey,
  parseBaseUrl,
  placementsOn,
  publicUrl,
  withHost,
} from '../../utils/studio/fileHosts';
import type { FileHost, Placement } from '../../utils/studio/fileHosts';
import { detectLayout, LAYOUT_LABELS } from '../../utils/studio/layout';
import type { FolderLayout } from '../../utils/studio/layout';
import { planHostChange } from '../../utils/studio/moves';
import type { MovePlan } from '../../utils/studio/moves';
import { CHECK_FILE, checkConnection, STUDIO_CORS_POLICY } from '../../utils/studio/s3Store';
import { ModalWrapper } from '../modals/ModalWrapper';
import { browserAddressNetwork, downloadBytes } from './addressNetwork';
import { applyMove, runMove } from './runMove';
import { closeFileHosts, lockHost, openFileHosts, s3SessionFor, unlockHost, updateStudio, useStudioSnapshot } from './studioStore';
import './Studio.css';

const ALLOW_LOCAL = import.meta.env.DEV;

const FOUND_LABELS: Record<string, string> = {
  artist: LAYOUT_LABELS.artist,
  release: LAYOUT_LABELS.release,
  flat: 'Feeds in the top folder',
  mixed: 'More than one layout',
  none: 'No feed files yet',
};

function statusLabel(result: AddressResult | undefined): string {
  if (!result) return '';
  return { ok: '✅ There', loads: '✅ Loads', missing: '❌ Missing', different: '⚠️ Different', unreadable: '⚠️ Not read' }[result.status];
}

function HostCard({ host, placements }: { host: FileHost; placements: Placement[] }) {
  const { unlocked } = useStudioSnapshot();
  const [results, setResults] = useState<Record<string, AddressResult>>({});
  const [checking, setChecking] = useState(false);
  const found = detectLayout(placements.flatMap(p => p.files.filter(f => f.role === 'feed').map(f => f.path)));
  const agrees = found.layout === host.layout || found.layout === 'none';
  const provider = host.s3 ? providerById(host.s3.provider as ProviderId) : null;

  const check = async () => {
    setChecking(true);
    setResults({});
    await checkAddresses(addressTargets(host, placements), browserAddressNetwork, result =>
      setResults(prev => ({ ...prev, [result.url]: result }))
    );
    setChecking(false);
  };

  const forget = () => {
    const what = placements.length > 0 ? ` and what MSP knows about its ${placements.length} release${placements.length === 1 ? '' : 's'}` : '';
    if (!window.confirm(`Forget “${host.name}”${what} in this browser? No file on the host changes.`)) return;
    lockHost(host.id);
    updateStudio(state => ({
      hosts: state.hosts.filter(h => h.id !== host.id),
      placements: state.placements.filter(p => p.hostId !== host.id),
    }));
  };

  return (
    <article className="studio-host" data-host-id={host.id}>
      <header className="studio-host-head">
        <h3>{host.name}</h3>
        <span className="studio-badge">{host.kind === 's3' ? `S3 storage: ${provider?.name ?? 'S3'}` : 'Upload it yourself'}</span>
      </header>
      <dl className="studio-facts">
        <dt>Public address</dt>
        <dd><code>{host.publicBaseUrl}{host.folder ? `${host.folder}/` : ''}</code></dd>
        {host.s3 && (
          <>
            <dt>Bucket</dt>
            <dd><code>{host.s3.bucket}</code> at <code>{host.s3.endpoint}</code></dd>
          </>
        )}
        <dt>Folder layout</dt>
        <dd>
          {LAYOUT_LABELS[host.layout]}
          {' · '}
          <span className={agrees ? 'studio-ok' : 'studio-warn'}>
            {agrees ? 'The files on the host agree.' : `Found on the host: ${FOUND_LABELS[found.layout]}.`}
          </span>
        </dd>
        {(host.earlierBaseUrls?.length ?? 0) > 0 && (
          <>
            <dt>Earlier addresses</dt>
            <dd>{host.earlierBaseUrls!.map(url => <code key={url}>{url} </code>)}</dd>
          </>
        )}
      </dl>

      <div className="studio-files" aria-label={`Files on ${host.name}`}>
        {placements.length === 0 && <p className="studio-muted">No release on this host yet. Open a release and use its File host section.</p>}
        {placements.map(placement => (
          <details key={placement.podcastGuid} className="studio-release" open={placements.length <= 3}>
            <summary>
              <strong>{placement.title || 'Untitled'}</strong> <span className="studio-muted">— {feedUrlOf(host, placement)}</span>
            </summary>
            <ul className="studio-tree">
              {[...placement.files].sort((a, b) => a.path.localeCompare(b.path)).map(file => {
                const url = publicUrl(host, file.path);
                const result = results[url];
                return (
                  <li key={file.path} data-path={file.path}>
                    <code>{objectKey(host, file.path)}</code>
                    <span className="studio-role">{file.role === 'feed' ? 'feed' : file.role === 'image' ? 'cover' : 'song'}</span>
                    {result && <span className={`studio-status studio-status-${result.status}`} title={result.detail}>{statusLabel(result)}</span>}
                    {result && result.status !== 'ok' && <span className="studio-muted studio-detail">{result.detail}</span>}
                  </li>
                );
              })}
            </ul>
            {(placement.moves?.length ?? 0) > 0 && (
              <p className="studio-muted">
                Moved: {placement.moves!.map(m => `${m.from} → ${m.to}`).join('; ')}
              </p>
            )}
          </details>
        ))}
      </div>

      <div className="studio-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={() => openFileHosts({ name: 'settings', hostId: host.id })}>Settings</button>
        {host.kind === 's3' && (unlocked.has(host.id)
          ? <button type="button" className="btn btn-secondary btn-small" onClick={() => lockHost(host.id)}>Lock</button>
          : <button type="button" className="btn btn-primary btn-small" onClick={() => openFileHosts({ name: 'key', hostId: host.id })}>Enter the Key</button>)}
        {placements.length > 0 && (
          <button type="button" className="btn btn-secondary btn-small" onClick={check} disabled={checking}>
            {checking ? 'Checking…' : 'Check the Addresses'}
          </button>
        )}
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-secondary btn-small" onClick={forget}>Forget</button>
      </div>
    </article>
  );
}

function HostList() {
  const { studio } = useStudioSnapshot();
  return (
    <div className="studio-page">
      <p className="studio-intro">
        A file host is where your songs, art and feed files live. MSP puts each release in its own folder with short
        file names, for example <code>sara-jade/my-album/my-album.xml</code> and <code>01-first-song.mp3</code>.
      </p>
      {studio.hosts.length === 0 && <p className="studio-muted">You have no file host yet.</p>}
      {studio.hosts.map(host => (
        <HostCard key={host.id} host={host} placements={placementsOn(studio, host.id)} />
      ))}
    </div>
  );
}

function AddHostForm() {
  const [kind, setKind] = useState<'manual' | 's3'>('manual');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [folder, setFolder] = useState('');
  const [layout, setLayout] = useState<FolderLayout>('artist');
  const [providerId, setProviderId] = useState<ProviderId>('r2');
  const [apiUrl, setApiUrl] = useState('');
  const [bucket, setBucket] = useState('');
  const [region, setRegion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const provider = providerById(providerId);

  const save = () => {
    const base = parseBaseUrl(baseUrl, ALLOW_LOCAL);
    if (!base.ok) return setError(base.error);
    const host: FileHost = {
      id: newHostId(),
      name: name.trim() || (kind === 's3' ? `${provider.name} bucket` : 'My website'),
      kind,
      publicBaseUrl: base.url,
      folder: normalizeFolder(folder),
      layout,
    };
    if (kind === 's3') {
      const parsed = parseS3ApiUrl(apiUrl, provider, ALLOW_LOCAL);
      if (!parsed.ok) return setError(parsed.error);
      const bucketName = (parsed.bucket ?? bucket).trim();
      if (!bucketName) return setError('Type the bucket name.');
      const signingRegion = (parsed.region ?? (region.trim() || provider.defaultRegion || '')).trim();
      if (!signingRegion) return setError('Type the region of the bucket.');
      host.s3 = { provider: provider.id, endpoint: parsed.endpoint, bucket: bucketName, region: signingRegion, addressing: provider.addressing };
    }
    updateStudio(state => withHost(state, host));
    openFileHosts(kind === 's3' ? { name: 'key', hostId: host.id } : { name: 'list' });
  };

  return (
    <div className="studio-page studio-form">
      <fieldset className="studio-kinds">
        <legend>Which kind of host?</legend>
        <label className={`studio-kind ${kind === 'manual' ? 'selected' : ''}`}>
          <input type="radio" name="studio-kind" checked={kind === 'manual'} onChange={() => setKind('manual')} />
          <span><strong>Upload it yourself</strong><br />A folder that you upload by hand, for example to your website, Bandzoogle or Squarespace. MSP makes a .zip file of the folders.</span>
        </label>
        <label className={`studio-kind ${kind === 's3' ? 'selected' : ''}`}>
          <input type="radio" name="studio-kind" checked={kind === 's3'} onChange={() => setKind('s3')} />
          <span><strong>S3 or R2 storage</strong><br />Cloudflare R2, AWS S3, Backblaze B2 and others. MSP writes the files for you, from this browser.</span>
        </label>
      </fieldset>

      <div className="form-grid">
        <div className="form-group">
          <label className="form-label" htmlFor="studio-host-name">Name</label>
          <input id="studio-host-name" className="form-input" value={name} onChange={e => setName(e.target.value)} placeholder={kind === 's3' ? 'My R2 bucket' : 'My website'} />
        </div>
        {kind === 's3' && (
          <div className="form-group">
            <label className="form-label" htmlFor="studio-provider">Storage</label>
            <select id="studio-provider" className="form-select" value={providerId} onChange={e => setProviderId(e.target.value as ProviderId)}>
              {BUCKET_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        {kind === 's3' && (
          <div className="form-group">
            <label className="form-label" htmlFor="studio-api">S3 API address</label>
            <input id="studio-api" className="form-input" value={apiUrl} onChange={e => setApiUrl(e.target.value)} placeholder={provider.endpointExample} />
          </div>
        )}
        {kind === 's3' && (
          <div className="form-group">
            <label className="form-label" htmlFor="studio-bucket">Bucket (when the address does not name it)</label>
            <input id="studio-bucket" className="form-input" value={bucket} onChange={e => setBucket(e.target.value)} />
          </div>
        )}
        {kind === 's3' && provider.defaultRegion === null && (
          <div className="form-group">
            <label className="form-label" htmlFor="studio-region">Region</label>
            <input id="studio-region" className="form-input" value={region} onChange={e => setRegion(e.target.value)} placeholder={provider.regionHint ?? 'us-east-1'} />
          </div>
        )}
        <div className="form-group">
          <label className="form-label" htmlFor="studio-base">Public address</label>
          <input id="studio-base" className="form-input" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder={kind === 's3' ? provider.publicExample : 'https://example.com/music/'} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="studio-folder">Folder (optional)</label>
          <input id="studio-folder" className="form-input" value={folder} onChange={e => setFolder(e.target.value)} placeholder="releases" />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="studio-layout">Folder layout</label>
          <select id="studio-layout" className="form-select" value={layout} onChange={e => setLayout(e.target.value as FolderLayout)}>
            <option value="artist">{LAYOUT_LABELS.artist} (artist/album/album.xml)</option>
            <option value="release">{LAYOUT_LABELS.release} (album/album.xml)</option>
          </select>
        </div>
      </div>
      {kind === 's3' && (
        <details className="studio-cors">
          <summary>The CORS rule for the bucket (set it once, at {provider.name})</summary>
          <p className="studio-muted">MSP writes from this browser, so the bucket must allow it. This rule also allows DELETE, which a change of the folder needs.</p>
          <pre>{JSON.stringify(STUDIO_CORS_POLICY, null, 2)}</pre>
        </details>
      )}
      {error && <p className="studio-error" role="alert">{error}</p>}
      <div className="studio-actions">
        <button type="button" className="btn btn-primary" onClick={save}>Add the Host</button>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-secondary" onClick={() => openFileHosts()}>Cancel</button>
      </div>
    </div>
  );
}

function KeyForm({ host }: { host: FileHost }) {
  const keyIdRef = useRef<HTMLInputElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider = host.s3 ? providerById(host.s3.provider as ProviderId) : null;

  const use = async () => {
    if (!host.s3) return;
    const accessKeyId = keyIdRef.current?.value.trim() ?? '';
    const secret = secretRef.current?.value.trim() ?? '';
    if (!accessKeyId || !secret) return setError('Type the Access Key ID and the Secret Access Key.');
    setBusy(true);
    setError(null);
    const session = { place: host.s3, credentials: { accessKeyId, secretKey: await importS3Secret(secret) } };
    if (secretRef.current) secretRef.current.value = '';
    const checkKey = objectKey(host, CHECK_FILE);
    const result = await checkConnection(session, checkKey, publicUrl(host, CHECK_FILE), provider?.publicAcl ?? false);
    setBusy(false);
    if (!result.ok) {
      const where = { write: 'MSP could not write to the bucket.', 'public-read': 'MSP wrote a test file, but could not read it at the public address.', delete: 'MSP could not remove its test file.' }[result.step];
      return setError(`${where} ${result.message}`);
    }
    unlockHost(host.id, session);
    openFileHosts();
  };

  return (
    <form className="studio-page studio-form" onSubmit={e => { e.preventDefault(); void use(); }}>
      <p className="studio-intro">
        Enter the key of <strong>{host.name}</strong>. MSP keeps it in this tab only: a reload forgets it. MSP's server
        never sees it. Use a key that can only read, write and delete in this one bucket.
      </p>
      {provider && <p className="studio-muted">{provider.keySteps}</p>}
      <div className="form-grid">
        <div className="form-group">
          <label className="form-label" htmlFor="studio-key-id">Access Key ID</label>
          <input id="studio-key-id" ref={keyIdRef} className="form-input" autoComplete="off" spellCheck={false} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="studio-secret">Secret Access Key</label>
          <input id="studio-secret" ref={secretRef} type="password" className="form-input" autoComplete="off" />
        </div>
      </div>
      {error && <p className="studio-error" role="alert">{error}</p>}
      <div className="studio-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Checking the bucket…' : 'Use the Key'}</button>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-secondary" onClick={() => openFileHosts()}>Cancel</button>
      </div>
    </form>
  );
}

function HostSettings({ host }: { host: FileHost }) {
  const { studio, unlocked } = useStudioSnapshot();
  const { state, dispatch } = useFeed();
  const placements = useMemo(() => placementsOn(studio, host.id), [studio, host.id]);
  const [name, setName] = useState(host.name);
  const [folder, setFolder] = useState(host.folder);
  const [baseUrl, setBaseUrl] = useState(host.publicBaseUrl);
  const [layout, setLayout] = useState<FolderLayout>(host.layout);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [zip, setZip] = useState<{ data: Uint8Array; name: string } | null>(null);
  const [done, setDone] = useState(false);

  const review = () => {
    setError(null);
    const base = parseBaseUrl(baseUrl, ALLOW_LOCAL);
    if (!base.ok) return setError(base.error);
    const nextFolder = normalizeFolder(folder);
    // Name and layout change no file: the layout is for new releases, a feed on the host keeps its address.
    if (name.trim() !== host.name || layout !== host.layout) {
      updateStudio(s => withHost(s, { ...host, name: name.trim() || host.name, layout }));
    }
    if (nextFolder === host.folder && base.url === host.publicBaseUrl) {
      openFileHosts();
      return;
    }
    if (placements.length === 0) {
      updateStudio(s => withHost(s, { ...host, name: name.trim() || host.name, layout, folder: nextFolder, publicBaseUrl: base.url }));
      openFileHosts();
      return;
    }
    setPlan(planHostChange({ ...host, name: name.trim() || host.name, layout }, placements, { folder: nextFolder, publicBaseUrl: base.url }, new Date()));
  };

  const missing = plan?.releases.filter(r => !r.feedXml) ?? [];
  const needsKey = host.kind === 's3' && !unlocked.has(host.id);

  const run = async () => {
    if (!plan) return;
    setRunning(true);
    setError(null);
    setLog([]);
    try {
      const outcome = await runMove(plan, host, s3SessionFor(host.id), line => setLog(prev => [...prev, line]),
        host.s3 ? providerById(host.s3.provider as ProviderId).publicAcl : false);
      updateStudio(s => applyMove(s, plan, placements, new Date()));
      // The release open in the editor takes the new addresses too, with any edit not yet written kept.
      const open = state.album;
      if (plan.releases.some(r => r.podcastGuid.toLowerCase() === open.podcastGuid.trim().toLowerCase())) {
        dispatch({ type: 'UPDATE_ALBUM', payload: rewriteAddresses(open, plan.moved) });
      }
      if (outcome.zip) setZip({ data: outcome.zip, name: outcome.zipName });
      setDone(true);
    } catch (e) {
      setError(`The change stopped: ${e instanceof Error ? e.message : String(e)} The steps above are done; the host keeps its old settings in MSP.`);
    } finally {
      setRunning(false);
    }
  };

  if (plan) {
    const what = { folder: 'Change of the folder', address: 'Change of the public address', both: 'Change of the folder and the public address', none: 'No change' }[plan.kind];
    return (
      <div className="studio-page" aria-label="Review the change">
        <h3>Review: {what}</h3>
        <ul className="studio-plan">
          {plan.releases.map(r => (
            <li key={r.podcastGuid}>
              <strong>{r.title || 'Untitled'}</strong>
              <div className="studio-muted">Feed: <code>{r.oldFeedUrl}</code> → <code>{r.newFeedUrl}</code></div>
              {r.copies.length > 0 && <div className="studio-muted">{host.kind === 's3' ? 'MSP copies' : 'You move'} {r.copies.filter(c => c.role !== 'feed').length} files to the new folder{host.kind === 's3' ? ', then removes the old copies' : ''}.</div>}
              <div className="studio-muted">
                {plan.pointersOnHost && host.kind === 's3'
                  ? 'MSP writes a pointer file at the old feed address.'
                  : 'MSP gives you a pointer file for the old feed address, to upload there.'}
              </div>
              {!r.feedXml && <div className="studio-error">MSP has no copy of this release in this browser. Open it and write it to this host once, then try again.</div>}
            </li>
          ))}
        </ul>
        <p className="studio-muted">The feed GUID and every track GUID stay the same. A pointer file is the whole feed with <code>&lt;itunes:new-feed-url&gt;</code>, so podcast apps find the new address.</p>
        {needsKey && <p className="studio-error">Enter the key of this host first.</p>}
        {log.length > 0 && <ol className="studio-log" aria-label="Steps">{log.map((line, i) => <li key={i}>{line}</li>)}</ol>}
        {error && <p className="studio-error" role="alert">{error}</p>}
        {done && (
          <p className="studio-ok" role="status">
            The change is done.{zip ? ' Download the .zip file and upload its files as its README says.' : ''} Then use the Podping button, so podcast apps read the feeds again.
          </p>
        )}
        <div className="studio-actions">
          {!done && (
            <button type="button" className="btn btn-primary" onClick={run} disabled={running || missing.length > 0 || needsKey}>
              {running ? 'Working…' : 'Make the Change'}
            </button>
          )}
          {needsKey && !done && <button type="button" className="btn btn-secondary" onClick={() => openFileHosts({ name: 'key', hostId: host.id })}>Enter the Key</button>}
          {zip && <button type="button" className="btn btn-primary" onClick={() => downloadBytes(zip.data, zip.name, 'application/zip')}>Download the .zip</button>}
          <div style={{ flex: 1 }} />
          <button type="button" className="btn btn-secondary" onClick={() => (done ? openFileHosts() : setPlan(null))}>{done ? 'Done' : 'Back'}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-page studio-form">
      <div className="form-grid">
        <div className="form-group">
          <label className="form-label" htmlFor="studio-set-name">Name</label>
          <input id="studio-set-name" className="form-input" value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="studio-set-base">Public address</label>
          <input id="studio-set-base" className="form-input" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="studio-set-folder">Folder</label>
          <input id="studio-set-folder" className="form-input" value={folder} onChange={e => setFolder(e.target.value)} placeholder="(the top folder)" />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="studio-set-layout">Folder layout for new releases</label>
          <select id="studio-set-layout" className="form-select" value={layout} onChange={e => setLayout(e.target.value as FolderLayout)}>
            <option value="artist">{LAYOUT_LABELS.artist}</option>
            <option value="release">{LAYOUT_LABELS.release}</option>
          </select>
        </div>
      </div>
      {placements.length > 0 && (
        <p className="studio-muted">
          A change of the folder or the public address moves the {placements.length} release{placements.length === 1 ? '' : 's'} on this host.
          You see each step before MSP does it.
        </p>
      )}
      {error && <p className="studio-error" role="alert">{error}</p>}
      <div className="studio-actions">
        <button type="button" className="btn btn-primary" onClick={review}>{placements.length > 0 ? 'Review the Change' : 'Save'}</button>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-secondary" onClick={() => openFileHosts()}>Cancel</button>
      </div>
    </div>
  );
}

/** Mounted once in App.tsx; opens from the menu and from the editor section. */
export function FileHostsRoot() {
  const { studio, view } = useStudioSnapshot();
  if (view.name === 'closed') return null;
  const host = 'hostId' in view ? studio.hosts.find(h => h.id === view.hostId) : undefined;
  const title =
    view.name === 'add' ? 'Add a File Host'
      : view.name === 'key' ? 'Enter the Key'
        : view.name === 'settings' ? `Settings: ${host?.name ?? ''}`
          : 'File Hosts';
  const footer = view.name === 'list' ? (
    <div style={{ display: 'flex', width: '100%', gap: '8px' }}>
      <button type="button" className="btn btn-primary" onClick={() => openFileHosts({ name: 'add' })}>Add a File Host</button>
      <div style={{ flex: 1 }} />
      <button type="button" className="btn btn-secondary" onClick={closeFileHosts}>Close</button>
    </div>
  ) : undefined;

  return (
    <ModalWrapper isOpen onClose={closeFileHosts} title={<>🗂️ {title}</>} footer={footer} className="studio-modal">
      {view.name === 'list' && <HostList />}
      {view.name === 'add' && <AddHostForm />}
      {view.name === 'key' && host && <KeyForm host={host} />}
      {view.name === 'settings' && host && <HostSettings key={host.id} host={host} />}
      {'hostId' in view && !host && <p className="studio-error">This host is gone.</p>}
    </ModalWrapper>
  );
}
