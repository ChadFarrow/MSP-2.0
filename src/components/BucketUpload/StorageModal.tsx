// "My storage" (beta): the window where the artist connects a storage bucket,
// unlocks a saved key, locks it or forgets it. It opens from the hamburger menu
// and from the album's "Upload to my own storage" section, so the host
// connection stays apart from the album form. One bucket per browser.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useFeed } from '../../store/feedStore';
import type { Album } from '../../types/feed';
import { ModalWrapper } from '../modals/ModalWrapper';
import { BetaTag } from '../BetaTag';
import { BucketConnect, BucketUnlock } from './BucketConnect';
import { testOnlyReason } from '../../utils/bucketHost';
import { providerById } from '../../utils/bucketProviders';
import { isDesktopApp } from '../../utils/desktopApp';
import { deleteStoredBucket, getSession, loadStoredBucket, lockSession, subscribeSession } from '../../utils/bucketKeys';
import type { BucketSession, StoredBucket } from '../../utils/bucketKeys';
import './BucketUpload.css';

/** The album's files look like they live in a bucket (a self link, or r2.dev media), so a missing key means a new computer. */
export function looksBucketHosted(album: Album): boolean {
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

/** The saved (locked) key of this browser; undefined while it loads. Read again when the session or `refresh` changes. */
export function useStoredBucket(refresh: unknown = null): [StoredBucket | null | undefined, (record: StoredBucket | null) => void] {
  const session = useSyncExternalStore(subscribeSession, getSession, getSession);
  const [stored, setStored] = useState<StoredBucket | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadStoredBucket().then(record => { if (live) setStored(record); }, () => { if (live) setStored(null); });
    return () => { live = false; };
  }, [session, refresh]);
  return [stored, setStored];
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

export function StorageModal({ onClose }: { onClose: () => void }) {
  const { state } = useFeed();
  const session = useSyncExternalStore(subscribeSession, getSession, getSession);
  const [stored, setStored] = useStoredBucket();
  const [notice, setNotice] = useState<string | null>(null);

  const forget = async () => {
    if (!window.confirm('Forget the key in this browser? Your files and feeds in the bucket stay. To upload again, you paste a key again.')) return;
    lockSession();
    await deleteStoredBucket().catch(() => {});
    setStored(null);
    setNotice(null);
  };

  let body;
  if (isDesktopApp()) {
    body = <p className="bucket-intro">Uploading to your own storage works in the web app for now: open musicsideproject.com in a browser.</p>;
  } else if (session) {
    body = (
      <>
        <ConnectedBar session={session} onForget={forget} />
        {notice && <p className="bucket-message bucket-warning">{notice}</p>}
      </>
    );
  } else if (stored === undefined) {
    body = <p className="bucket-hint">Loading…</p>;
  } else if (stored) {
    // An unlocked key needs nothing more here: back to the album.
    body = <BucketUnlock stored={stored} onForgotten={() => setStored(null)} onUnlocked={onClose} />;
  } else {
    // A connection with nothing to read closes the window; one with a notice keeps it open to show it.
    body = <BucketConnect newDeviceHint={looksBucketHosted(state.album)} onConnected={next => (next ? setNotice(next) : onClose())} />;
  }

  return (
    <ModalWrapper
      isOpen
      onClose={onClose}
      title="☁️ My storage"
      className="storage-modal"
      footer={
        <div style={{ display: 'flex', width: '100%' }}>
          <div style={{ flex: 1 }} />
          <button type="button" className="btn btn-secondary" onClick={onClose}>{session ? 'Done' : 'Close'}</button>
        </div>
      }
    >
      <div className="beta-field bucket-upload">
        <p className="bucket-beta-line"><BetaTag /> Your own storage: you keep the files, MSP builds the feed.</p>
        {body}
      </div>
    </ModalWrapper>
  );
}
