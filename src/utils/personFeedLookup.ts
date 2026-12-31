import { readFeedIdentity } from './feedIdentity';
import { lookupPublisherFeed } from './publisherLookup';
import type { Person } from '../types/feed';

// The lookup behind a credit's "Person feed URL" field (podcast-namespace
// discussion #800, not adopted). It fills the feed's GUID from the feed itself
// first: a person feed is new, so Podcast Index often does not hold it yet, and
// the GUID the feed states is the one a credit must name. Podcast Index is the
// fallback for a feed MSP cannot read. Any medium is accepted: a credit may
// point to a person feed, or to the publisher feed of a band or a stage name
// (the musicindex hybrid model, which goes beyond #800 as written).
//
// No new /api call here: readFeedIdentity (the reader of the publisher GUID, with
// its time limit) and lookupPublisherFeed are the existing helpers.

export interface LinkedFeed {
  feedGuid: string;
  medium: string | null;
  title: string | null;
  /** Where the GUID came from: the feed's own XML, or Podcast Index. */
  source: 'feed' | 'podcastindex';
}

export type LinkedFeedResult = { ok: true; feed: LinkedFeed } | { ok: false; error: string };

/** The mediums a credit's feed can have: a person, or a publisher (band, stage name). */
export const isCreditTargetMedium = (medium: string | null): boolean =>
  medium === null || medium === 'person' || medium === 'publisher';

/** Find the GUID of the feed at `feedUrl`. Never throws. */
export async function lookupLinkedFeed(feedUrl: string): Promise<LinkedFeedResult> {
  const url = feedUrl.trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Enter the feed URL first (https://…)' };

  const read = await readFeedIdentity(url);
  if (read.ok && read.identity.feedGuid) {
    const { feedGuid, medium, title } = read.identity;
    return { ok: true, feed: { feedGuid, medium: medium || null, title, source: 'feed' } };
  }

  const pi = await lookupPublisherFeed(url);
  if (!pi.ok) return { ok: false, error: 'Could not read that feed, and Podcast Index does not have it' };
  return { ok: true, feed: { feedGuid: pi.feed.feedGuid, medium: null, title: pi.feed.title, source: 'podcastindex' } };
}

/** Show a credit's person feed fields: beta on, or the credit already has one. */
export const showsPersonFeedFields = (person: Person, showBeta: boolean): boolean =>
  showBeta || !!person.feedGuid || !!person.feedUrl;
