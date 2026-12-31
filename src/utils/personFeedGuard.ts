// A person feed (medium person, podcast-namespace discussion #800) is a proposal,
// not adopted: Podcast Index does not index the medium and podping does not define
// it. So MSP builds the file and does not send it anywhere. This is the one list of
// what is refused, read by the Save modal and the Podping dialog.

/** Save destinations that put a feed on a public address or tell an index about it. */
const REFUSED_FOR_PERSON_FEED: ReadonlySet<string> = new Set(['hosted', 'podcastIndex', 'blossom', 'nsite']);

/** Said in place of the refused steps. */
export const PERSON_FEED_NOT_SENT =
  'This is a person feed, a test format. MSP does not host it, submit it to Podcast Index or send a podping for it. Download the file and host it yourself.';

export const isPersonFeedMedium = (medium: string | null | undefined): boolean =>
  medium?.trim().toLowerCase() === 'person';

/** True when a feed with this medium must not be saved to this destination. */
export const isRefusedForPersonFeed = (destination: string, medium: string | null | undefined): boolean =>
  isPersonFeedMedium(medium) && REFUSED_FOR_PERSON_FEED.has(destination);
