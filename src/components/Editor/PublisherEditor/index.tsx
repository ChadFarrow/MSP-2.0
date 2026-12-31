import { useFeed } from '../../../store/feedStore';
import { PublisherInfoSection } from './PublisherInfoSection';
import { PublisherArtworkSection } from './PublisherArtworkSection';
import { CatalogFeedsSection } from './CatalogFeedsSection';
import { PublisherValueSection } from './PublisherValueSection';
import { PublisherFundingSection } from './PublisherFundingSection';
import { PublisherPeopleSection } from './PublisherPeopleSection';
import { PublisherFeedReminderSection } from './PublisherFeedReminderSection';
import { DownloadCatalogSection } from './DownloadCatalogSection';
import { PublishSection } from './PublishSection';
import { shouldShowPublishSection } from '../../../utils/publisherPublish';
import { FeedCheckPanel } from '../../FeedCheckPanel';
import { useLinkBackStatus, type LinkBackState } from './useLinkBackStatus';

// What a person feed's sections get instead: no check, no status.
const NO_LINK_BACK: LinkBackState = {
  statusFor: () => undefined,
  checkItems: async () => {},
  checkAll: async () => {},
  markLinked: () => {},
  checkingAll: false,
};

export function PublisherEditor() {
  const { state, dispatch } = useFeed();
  const { publisherFeed, publisherFeedInstance } = state;
  // Before the early return below: hooks must run on every render.
  // A person feed (#800) gets no publisher link-back check: see below.
  const publisherLinkBack = useLinkBackStatus(publisherFeed?.medium === 'person' ? null : publisherFeed, publisherFeedInstance);
  const linkBack = publisherFeed?.medium === 'person' ? NO_LINK_BACK : publisherLinkBack;

  if (!publisherFeed) {
    return (
      <main className="main-content">
        <div className="editor-panel">
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
            No publisher feed loaded. Create a new publisher feed or import an existing one.
          </div>
        </div>
      </main>
    );
  }

  // Show PublishSection whenever the catalog has an MSP-hosted album: it writes the
  // link back into those, and skips the rest. It used to need every album on MSP,
  // so one Wavlake or self-hosted album hid it and no MSP album got its link.
  // A person feed (#800) is confirmed by a feedGuid on the album's podcast:person,
  // not by <podcast:publisher>. The publish, the reminder and the link-back
  // check, and the catalog download (it stamps <podcast:publisher> into each
  // album) write or read the publisher half, so they are hidden for it.
  const isPersonFeed = publisherFeed.medium === 'person';
  const showPublishSection = !isPersonFeed && shouldShowPublishSection(publisherFeed.remoteItems);

  return (
    <main className="main-content">
      <div className="editor-panel">
        <FeedCheckPanel />
        <PublisherInfoSection publisherFeed={publisherFeed} dispatch={dispatch} feedInstance={publisherFeedInstance} />
        <PublisherArtworkSection publisherFeed={publisherFeed} dispatch={dispatch} />
        <PublisherPeopleSection publisherFeed={publisherFeed} dispatch={dispatch} />
        <CatalogFeedsSection publisherFeed={publisherFeed} dispatch={dispatch} linkBack={linkBack} />
        <PublisherValueSection publisherFeed={publisherFeed} dispatch={dispatch} />
        <PublisherFundingSection publisherFeed={publisherFeed} dispatch={dispatch} />
        {!isPersonFeed && <PublisherFeedReminderSection publisherFeed={publisherFeed} feedInstance={publisherFeedInstance} />}
        {!isPersonFeed && <DownloadCatalogSection publisherFeed={publisherFeed} feedInstance={publisherFeedInstance} linkBack={linkBack} />}
        {showPublishSection && <PublishSection publisherFeed={publisherFeed} linkBack={linkBack} />}
      </div>
    </main>
  );
}
