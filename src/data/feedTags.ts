// Every tag MSP writes in a feed, for the people who read about it. One source for
// docs/feed-versions.md and the tag list in public/llms.txt, which feedTags.test.ts
// writes and checks. docs/claude/feed-updates.md has the rules; the short form:
//
// - Only what MSP offers with Beta Features off. A tag that only a beta feature
//   writes stands in BETA_TAGS, by name, until the feature leaves beta: it then
//   moves to FEED_TAGS and gets its own version in feedUpdates.ts. A tag of which
//   only a part is beta (rel on <podcast:remoteItem>) is listed without that part.
// - The words are for artists: "you" is the artist. A tag stands in angle brackets, as in the feed; the
//   pages turn it into code.

import type { FeedType } from '../types/feed';

export interface FeedTag {
  /** The name, as `podcast:person`. A direct child of <channel> or <item>. */
  tag: string;
  /** The tags inside it. */
  contains?: string[];
  /** What it is for, in plain words. */
  what: string;
  feeds: FeedType[];
  /** 'feed': once for the whole feed. 'song': on each song or video. */
  on: ('feed' | 'song')[];
  /** 'both': MSP fills it in, and the artist can change it. */
  by: 'artist' | 'msp' | 'both';
  /** The version in feedUpdates.ts that first had it. */
  since: number;
}

const ALL: FeedType[] = ['album', 'video', 'publisher'];
const MUSIC: FeedType[] = ['album', 'video'];

export const FEED_TAGS: FeedTag[] = [
  { tag: 'podcast:guid', what: 'The permanent ID of the feed. Apps know the feed by it, also when its address changes.', feeds: ALL, on: ['feed'], by: 'both', since: 1 },
  { tag: 'podcast:medium', what: 'Says what the feed is: music, video or publisher (a catalog of releases).', feeds: ALL, on: ['feed'], by: 'msp', since: 1 },
  { tag: 'podcast:value', contains: ['podcast:valueRecipient'], what: 'Who gets paid over Lightning when a listener sends sats, and the share of each one. A song can have its own split.', feeds: ALL, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'podcast:person', what: 'The credits: who played, sang, wrote or produced, with their role, a picture and a link. A song can have its own credits.', feeds: MUSIC, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'podcast:location', what: 'Where you are based or where you made the music, and a place the music is about.', feeds: ALL, on: ['feed'], by: 'artist', since: 2 },
  { tag: 'podcast:funding', what: 'A link where fans can support you another way, such as Patreon or Ko-fi.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'podcast:image', what: 'More pictures beside the main art, such as a banner or a wide background.', feeds: ALL, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'podcast:transcript', what: 'A link to a file with the lyrics, timed so that apps can show them as the song plays.', feeds: MUSIC, on: ['song'], by: 'artist', since: 1 },
  { tag: 'podcast:episode', what: 'The track number. Music apps play an album in this order.', feeds: MUSIC, on: ['song'], by: 'both', since: 1 },
  { tag: 'podcast:season', what: 'Always 1: the songs of one release are one season.', feeds: MUSIC, on: ['song'], by: 'msp', since: 1 },
  { tag: 'podcast:publisher', contains: ['podcast:remoteItem'], what: 'Links the release to the feed of its artist or label.', feeds: MUSIC, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'podcast:remoteItem', what: 'A release in the catalog of an artist or label. The feed has one for each release.', feeds: ['publisher'], on: ['feed'], by: 'artist', since: 1 },
  { tag: 'podcast:txt', what: 'Your public Nostr key (npub), so that apps can find you on Nostr.', feeds: MUSIC, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'podcast:block', what: 'Asks every Podcasting 2.0 service not to list the feed.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },

  { tag: 'itunes:author', what: 'The name of the artist, band or label.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'itunes:image', what: 'The art. A song with no art of its own shows the art of the release.', feeds: ALL, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'itunes:explicit', what: 'Says if the feed or the song has explicit content.', feeds: ALL, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'itunes:duration', what: 'How long the song or video is.', feeds: MUSIC, on: ['song'], by: 'both', since: 1 },
  { tag: 'itunes:category', what: 'The category in podcast directories: Music. A feed that came with other categories keeps them.', feeds: ALL, on: ['feed'], by: 'msp', since: 1 },
  { tag: 'itunes:keywords', what: 'Words that help people find the feed.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'itunes:owner', contains: ['itunes:name', 'itunes:email'], what: 'The name and email address that directories use to reach the owner of the feed.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'itunes:block', what: 'Asks podcast directories, such as Apple Podcasts and the Podcast Index, not to list the feed.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },

  { tag: 'title', what: 'The name of the release, the catalog or the song.', feeds: ALL, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'description', what: 'A text about the release, the catalog or the song.', feeds: ALL, on: ['feed', 'song'], by: 'artist', since: 1 },
  { tag: 'enclosure', what: 'The music or video file: its address, type and size. You give the address, and MSP reads the size.', feeds: MUSIC, on: ['song'], by: 'artist', since: 1 },
  { tag: 'guid', what: 'The permanent ID of the song. Apps know the song by it.', feeds: MUSIC, on: ['song'], by: 'both', since: 1 },
  { tag: 'pubDate', what: 'The release date. You can change it on each song.', feeds: ALL, on: ['feed', 'song'], by: 'both', since: 1 },
  { tag: 'lastBuildDate', what: 'When the feed was last saved.', feeds: ALL, on: ['feed'], by: 'msp', since: 1 },
  { tag: 'link', what: 'Your website.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'language', what: 'The language of the feed.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'image', contains: ['url', 'title', 'link', 'description'], what: 'The same art once more, for readers that know only plain RSS.', feeds: ALL, on: ['feed'], by: 'artist', since: 1 },
  { tag: 'generator', what: 'Says that MSP made the feed, and which version of the feed it is.', feeds: ALL, on: ['feed'], by: 'msp', since: 1 },
  { tag: 'atom:link', what: 'The address of the feed itself, when MSP opened it from that address.', feeds: ['publisher'], on: ['feed'], by: 'msp', since: 1 },
];

/**
 * Tags MSP has no field for. It writes them back when the feed that it opened has them.
 * It does so with almost every tag; these are the ones people ask about.
 */
export const KEPT_TAGS: { tag: string; what: string; on: 'feed' | 'song' | 'value' }[] = [
  { tag: 'podcast:locked', what: 'asks other hosts not to import the feed', on: 'feed' },
  { tag: 'podcast:podroll', what: 'feeds that the artist recommends', on: 'feed' },
  { tag: 'podcast:trailer', what: 'a trailer', on: 'feed' },
  { tag: 'podcast:license', what: 'the license', on: 'feed' },
  { tag: 'podcast:liveItem', what: 'a live show', on: 'feed' },
  { tag: 'podcast:chapters', what: 'chapters', on: 'song' },
  { tag: 'podcast:soundbite', what: 'a short part to share', on: 'song' },
  { tag: 'podcast:socialInteract', what: 'where to comment', on: 'song' },
  { tag: 'podcast:valueTimeSplit', what: 'other payees for a part of the time', on: 'value' },
  { tag: 'managingEditor', what: 'the contact for the content', on: 'feed' },
  { tag: 'webMaster', what: 'the contact for technical questions', on: 'feed' },
  { tag: 'content:encoded', what: 'a longer text with layout', on: 'song' },
];

/** Tags that only a beta feature writes. They are in no list that people read. */
export const BETA_TAGS = ['podcast:alternateEnclosure', 'podcast:source', 'podcast:pinned'];
