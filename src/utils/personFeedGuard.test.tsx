import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { isRefusedForPersonFeed, PERSON_FEED_NOT_SENT } from './personFeedGuard';
import { PodpingModal } from '../components/modals/PodpingModal';

afterEach(() => { vi.unstubAllGlobals(); });

describe('the guard on a person feed (medium person, #800)', () => {
  it('refuses every destination that hosts or announces the feed', () => {
    for (const destination of ['hosted', 'podcastIndex', 'blossom', 'nsite']) {
      expect(isRefusedForPersonFeed(destination, 'person'), destination).toBe(true);
      expect(isRefusedForPersonFeed(destination, ' Person '), destination).toBe(true);
    }
  });

  it('leaves the ways to keep the file', () => {
    for (const destination of ['local', 'download', 'clipboard', 'nostr']) {
      expect(isRefusedForPersonFeed(destination, 'person'), destination).toBe(false);
    }
  });

  it('refuses nothing for any other medium, or for none', () => {
    for (const medium of ['publisher', 'music', 'video', '', null, undefined]) {
      expect(isRefusedForPersonFeed('hosted', medium)).toBe(false);
      expect(isRefusedForPersonFeed('podcastIndex', medium)).toBe(false);
    }
  });

  it('the Podping dialog says why, and only for a person feed', () => {
    // The dialog reads the focus on its first render; these tests have no DOM.
    vi.stubGlobal('document', { activeElement: null });
    const dialog = (medium: string) => renderToStaticMarkup(<PodpingModal onClose={() => {}} feedGuid="" medium={medium} />);
    expect(dialog('person')).toContain(PERSON_FEED_NOT_SENT);
    expect(dialog('publisher')).not.toContain(PERSON_FEED_NOT_SENT);
  });
});
