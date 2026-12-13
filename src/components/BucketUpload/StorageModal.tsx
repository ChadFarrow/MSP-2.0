// "My storage" (beta): the window where the artist connects a storage bucket,
// unlocks a saved key, locks it or forgets it. It opens from the hamburger menu
// and from the album's "Upload to my own storage" section, so the host
// connection stays apart from the album form. One bucket per browser.
import { useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useFeed } from '../../store/feedStore';
import { ModalWrapper } from '../modals/ModalWrapper';
import { BetaTag } from '../BetaTag';
import { BucketConnect, BucketUnlock } from './BucketConnect';
import { testOnlyReason } from '../../utils/bucketHost';
import { providerById } from '../../utils/bucketProviders';
import { isDesktopApp } from '../../utils/desktopApp';
import { deleteStoredBucket, getSession, lockSession, subscribeSession } from '../../utils/bucketKeys';
import type { BucketSession } from '../../utils/bucketKeys';
import { looksBucketHosted, storedBucketChanged, useStoredBucket } from './storageState';
import './BucketUpload.css';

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
          : 'This key is not saved: it goes when you close or reload the page, or after 15 minutes without an upload.'}
      </p>
      {testOnly && <p className="bucket-message bucket-warning">{testOnly}</p>}
    </div>
  );
}

export function StorageModal({ onClose }: { onClose: () => void }) {
  const { state } = useFeed();
  const session = useSyncExternalStore(subscribeSession, getSession, getSession);
  const stored = useStoredBucket();
  const [notice, setNotice] = useState<string | null>(null);
  // Something was typed in the connect form (uncontrolled inputs: a close clears them,
  // and Cloudflare shows a secret only once). An overlay click, Escape or Close then asks first.
  const typed = useRef(false);

  const requestClose = () => {
    if (typed.current && !getSession() && !window.confirm('Close "My storage"? What you typed here is cleared, and a secret your host showed only once can not come back.')) return;
    onClose();
  };

  const forget = async () => {
    if (!window.confirm('Forget the key in this browser? Your files and feeds in the bucket stay. To upload again, you paste a key again.')) return;
    lockSession();
    await deleteStoredBucket().catch(() => {});
    storedBucketChanged();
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
    // After the unlock the session branch above shows the connection, with Done.
    body = <BucketUnlock stored={stored} onForgotten={storedBucketChanged} />;
  } else {
    // After a connect the session branch above shows the connection (and a notice, if any), with Done:
    // from the menu, maybe in Video or Publisher mode, nothing else shows that it worked.
    body = (
      <BucketConnect
        newDeviceHint={looksBucketHosted(state.album)}
        onTyped={() => { typed.current = true; }}
        onConnected={next => {
          // The form and its values are gone now: a later Close (after a Lock) has nothing to lose.
          typed.current = false;
          setNotice(next);
        }}
      />
    );
  }

  // A portal: the window opens from inside a collapsible Section, and a fixed overlay
  // must not depend on the Section's own layout.
  return createPortal(
    <ModalWrapper
      isOpen
      onClose={requestClose}
      title="☁️ My storage"
      className="storage-modal"
      footer={
        <div style={{ display: 'flex', width: '100%' }}>
          <div style={{ flex: 1 }} />
          <button type="button" className="btn btn-secondary" onClick={requestClose}>{session ? 'Done' : 'Close'}</button>
        </div>
      }
    >
      <div className="beta-field bucket-upload">
        <p className="bucket-beta-line"><BetaTag /> Your own storage: you keep the files, MSP builds the feed.</p>
        {body}
      </div>
    </ModalWrapper>,
    document.body
  );
}
