// "Upload to my own storage" (beta): the album's own steps: upload the songs
// and art (a whole folder or single files) and publish the feed next to them.
// The connection to the storage host (connect, unlock, lock, forget) lives in
// the "My storage" window (StorageModal.tsx), apart from the album form. The
// design, the security model and the tests are in docs/claude/bucket-upload.md.
import { useState, useSyncExternalStore } from 'react';
import { useFeed } from '../../store/feedStore';
import { Section } from '../Section';
import { BetaTag } from '../BetaTag';
import { BucketFiles } from './BucketFiles';
import { BucketPublish } from './BucketPublish';
import { StorageModal } from './StorageModal';
import { looksBucketHosted, useStoredBucket } from './storageState';
import { RESERVED_SLUGS, albumSlug, isValidSlug } from '../../utils/bucketFiles';
import { feedKey, publicUrlFor, testOnlyReason } from '../../utils/bucketHost';
import { providerById } from '../../utils/bucketProviders';
import { isDesktopApp } from '../../utils/desktopApp';
import { getPlacement, slugFromSelfLink } from '../../utils/bucketFeed';
import type { BucketPlacement } from '../../utils/bucketFeed';
import { getSession, subscribeSession } from '../../utils/bucketKeys';
import type { BucketSession } from '../../utils/bucketKeys';
import './BucketUpload.css';

/** One line on the connected bucket, with the way to its settings. The settings themselves are in the window. */
function ConnectedLine({ session, onOpen }: { session: BucketSession; onOpen: () => void }) {
  const provider = providerById(session.target.provider);
  const testOnly = testOnlyReason(provider, session.target.publicBaseUrl);
  return (
    <div className="bucket-connected">
      <p>
        Connected to the bucket <strong>{session.target.bucket}</strong> on {provider.name}.{' '}
        <button type="button" className="btn btn-secondary btn-small" onClick={onOpen}>Storage settings</button>
      </p>
      {!session.saved && <p className="bucket-hint">This key is not saved: it goes when you close or reload the page, or after 15 minutes without an upload.</p>}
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
        {!valid && (
          <span className="bucket-message bucket-error" role="alert">
            {RESERVED_SLUGS.has(slug)
              ? `"${slug}" is kept for your artist feed (${slug}.xml). Pick another folder name.`
              : 'Use 1 to 60 lowercase letters, numbers and hyphens, with no hyphen at either end.'}
          </span>
        )}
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
  const knownSlug = placedHere?.slug ?? slugFromSelfLink(album, target.publicBaseUrl);
  // A reserved name (an album feed at publisher.xml, from before the rule) can not be published
  // here, so it does not lock the field: the artist picks another folder.
  const fixedSlug = knownSlug && !RESERVED_SLUGS.has(knownSlug) ? knownSlug : null;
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
  const [open, setOpen] = useState(false);
  const stored = useStoredBucket();
  const openWindow = () => setOpen(true);

  let body;
  if (isDesktopApp()) {
    body = <p className="bucket-intro">Uploading to your own storage works in the web app for now: open musicsideproject.com in a browser.</p>;
  } else if (session) {
    body = (
      <>
        <ConnectedLine session={session} onOpen={openWindow} />
        <ConnectedSteps session={session} />
      </>
    );
  } else if (stored === undefined) {
    body = <p className="bucket-hint">Loading…</p>;
  } else if (stored) {
    body = (
      <div className="bucket-connected">
        <p>Your key for the bucket <strong>{stored.target.bucket}</strong> is saved in this browser, locked.</p>
        <div className="bucket-actions">
          <button type="button" className="btn btn-primary" onClick={openWindow}>Unlock my storage</button>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        {looksBucketHosted(state.album) && (
          <p className="bucket-message bucket-warning" role="note">
            This album's files look like they are in a storage bucket, but this browser has no key for it. MSP keeps your key only in the browser where you added
            it, never on its server. Connect your storage again to upload.
          </p>
        )}
        <p className="bucket-intro">
          Put this album's songs and art in your own storage bucket. MSP fills in every address, file size and length, then puts the feed next to them. First
          connect your storage: you do it once, in "My storage" (also in the menu).
        </p>
        <div className="bucket-actions">
          <button type="button" className="btn btn-primary" onClick={openWindow}>Connect my storage</button>
        </div>
      </>
    );
  }

  return (
    <Section id="section-bucket-upload" title="Upload to my own storage" icon="☁️">
      <div className="beta-field bucket-upload">
        <p className="bucket-beta-line"><BetaTag /> Your own storage: you keep the files, MSP builds the feed.</p>
        {body}
      </div>
      {open && <StorageModal onClose={() => setOpen(false)} />}
    </Section>
  );
}
