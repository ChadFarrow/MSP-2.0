// "Upload to my own storage" (beta): connect the artist's own bucket, upload
// the album's songs and art (a whole folder or single files), and publish the
// feed next to them. The design, the security model and the tests are in
// docs/claude/bucket-upload.md.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useFeed } from '../../store/feedStore';
import type { Album } from '../../types/feed';
import { Section } from '../Section';
import { BetaTag } from '../BetaTag';
import { BucketConnect, BucketUnlock } from './BucketConnect';
import { BucketFiles } from './BucketFiles';
import { BucketPublish } from './BucketPublish';
import { albumSlug, isValidSlug } from '../../utils/bucketFiles';
import { feedKey, publicUrlFor, testOnlyReason } from '../../utils/bucketHost';
import { providerById } from '../../utils/bucketProviders';
import { isDesktopApp } from '../../utils/desktopApp';
import { getPlacement, slugFromSelfLink } from '../../utils/bucketFeed';
import type { BucketPlacement } from '../../utils/bucketFeed';
import { deleteStoredBucket, getSession, loadStoredBucket, lockSession, subscribeSession } from '../../utils/bucketKeys';
import type { BucketSession, StoredBucket } from '../../utils/bucketKeys';
import './BucketUpload.css';


/** The album's files look like they live in a bucket (a self link, or r2.dev media), so a missing key means a new computer. */
function looksBucketHosted(album: Album): boolean {
  const raw = album.unknownChannelElements?.['atom:link'];
  const links = raw ? (Array.isArray(raw) ? raw : [raw]) : [];
  const hasSelf = links.some(l => typeof l === 'object' && l !== null && (l as Record<string, unknown>)['@_rel'] === 'self');
  const onR2Dev = [album.imageUrl, ...album.tracks.map(t => t.enclosureUrl)].some(url => {
    try {
      return !!url && new URL(url).hostname.endsWith('.r2.dev');
    } catch {
      return false;
    }
  });
  return hasSelf || onR2Dev;
}

function ConnectedBar({ session, onForget }: { session: BucketSession; onForget: () => void }) {
  const provider = providerById(session.target.provider);
  const testOnly = testOnlyReason(provider, session.target.publicBaseUrl);
  return (
    <div className="bucket-connected">
      <p>
        Connected to the bucket <strong>{session.target.bucket}</strong> on {provider.name}. Public address: <code className="bucket-code">{session.target.publicBaseUrl}</code>
      </p>
      <div className="bucket-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={lockSession}>Lock</button>
        <button type="button" className="btn btn-secondary btn-small" onClick={onForget}>Forget this key</button>
      </div>
      <p className="bucket-hint">
        {session.saved
          ? 'The key locks itself after 15 minutes without an upload; your passphrase opens it again.'
          : 'This key is not saved: it goes when you close or reload the page.'}
      </p>
      {testOnly && <p className="bucket-message bucket-warning">{testOnly}</p>}
    </div>
  );
}

function SlugStep({ slug, setSlug, locked, publicBase }: { slug: string; setSlug: (slug: string) => void; locked: boolean; publicBase: string }) {
  const valid = isValidSlug(slug);
  return (
    <div className="bucket-step">
      <h3 className="bucket-step-title">1. Album folder</h3>
      <div className="form-group">
        <label className="form-label" htmlFor="bucket-slug">Folder name</label>
        <input
          id="bucket-slug"
          className="form-input"
          value={slug}
          readOnly={locked}
          spellCheck={false}
          onChange={e => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
          aria-describedby="bucket-slug-hint"
        />
        <span id="bucket-slug-hint" className="bucket-hint">
          {locked
            ? 'This feed is published here, so the folder and the feed address stay as they are.'
            : <>Lowercase letters, numbers and hyphens. The feed goes next to the folder: <code className="bucket-code">{publicBase}{valid ? slug : '…'}.xml</code></>}
        </span>
        {!valid && <span className="bucket-message bucket-error" role="alert">Use 1 to 60 lowercase letters, numbers and hyphens, with no hyphen at either end.</span>}
      </div>
    </div>
  );
}

function ConnectedSteps({ session }: { session: BucketSession }) {
  const { state } = useFeed();
  const album = state.album;
  const target = session.target;
  const [placement, setPlacement] = useState<BucketPlacement | null>(() => (album.podcastGuid ? getPlacement(album.podcastGuid) : null));
  const placedHere = placement && placement.endpoint === target.endpoint && placement.bucket === target.bucket ? placement : null;
  const fixedSlug = placedHere?.slug ?? slugFromSelfLink(album, target.publicBaseUrl);
  const [typedSlug, setTypedSlug] = useState<string | null>(null);
  const slug = fixedSlug ?? typedSlug ?? albumSlug(album.title);
  const valid = isValidSlug(slug);

  return (
    <>
      <SlugStep slug={slug} setSlug={setTypedSlug} locked={!!fixedSlug} publicBase={target.publicBaseUrl} />
      {valid && (
        <>
          <BucketFiles session={session} slug={slug} />
          <BucketPublish session={session} slug={slug} onPublished={setPlacement} key={publicUrlFor(target, feedKey(slug))} />
        </>
      )}
    </>
  );
}

export function BucketUploadSection() {
  const { state } = useFeed();
  const session = useSyncExternalStore(subscribeSession, getSession, getSession);
  const [stored, setStored] = useState<StoredBucket | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadStoredBucket().then(record => { if (live) setStored(record); }, () => { if (live) setStored(null); });
    return () => { live = false; };
  }, [session]);

  const forget = async () => {
    if (!window.confirm('Forget the key in this browser? Your files and feeds in the bucket stay. To upload again, you paste a key again.')) return;
    lockSession();
    await deleteStoredBucket().catch(() => {});
    setStored(null);
  };

  let body;
  if (isDesktopApp()) {
    body = <p className="bucket-intro">Uploading to your own storage works in the web app for now: open musicsideproject.com in a browser.</p>;
  } else if (session) {
    body = (
      <>
        <ConnectedBar session={session} onForget={forget} />
        {notice && <p className="bucket-message bucket-warning">{notice}</p>}
        {/* A bucket placement belongs to one podcast:guid, so another album (New, an
            import, a new GUID) starts the steps again: its own folder, files and feed.
            Without the key, the folder, the picked files and the publish state of the
            last album stayed on screen. */}
        <ConnectedSteps session={session} key={state.album.podcastGuid} />
      </>
    );
  } else if (stored === undefined) {
    body = <p className="bucket-hint">Loading…</p>;
  } else if (stored) {
    body = <BucketUnlock stored={stored} onForgotten={() => setStored(null)} />;
  } else {
    body = <BucketConnect newDeviceHint={looksBucketHosted(state.album)} onConnected={setNotice} />;
  }

  return (
    <Section title="Upload to my own storage" icon="☁️">
      <div className="beta-field bucket-upload">
        <p className="bucket-beta-line"><BetaTag /> Your own storage: you keep the files, MSP builds the feed.</p>
        {body}
      </div>
    </Section>
  );
}
