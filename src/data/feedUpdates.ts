// What changed in the feeds MSP makes, one entry per change, oldest first.
//
// Every feed MSP saves names the newest entry's `version` in its <generator>
// tag ("... (feed format 3)"). When an artist opens a feed that an older MSP
// made, the editor shows the entries with a higher version than that feed's —
// so a returning artist hears what is new, and a new artist hears nothing.
// docs/claude/feed-updates.md has the rules; the short form:
//
// - Add an entry at the END, with `version` one higher than the last one.
//   Never change or reuse the version of an entry that has shipped.
// - kind 'auto': MSP now writes the feed differently and needs nothing from the
//   artist; the next save applies it. It never shows the banner by itself, only
//   a quiet line under the 'action' entries when a banner shows anyway.
// - kind 'action': MSP can now take new info, or has a new feature to use. The
//   banner lists it with a button that opens, scrolls to and highlights the
//   element whose id is `target`. Give that element the id in its component;
//   feedUpdates.test.ts fails while no component has it.
// - `applies` (optional) hides an entry for a feed that already has what it
//   asks for, so an artist who filled it in stops seeing it.
// - A beta feature gets no entry. It gets one when it moves into the main version.
// - `inFeed` and `later` are not for the banner. They say what happens to the tags,
//   for docs/feed-versions.md and public/llms.txt (feedTags.ts).

import type { Album, FeedType, PublisherFeed } from '../types/feed';

export interface FeedUpdate {
  /** The feed format this change starts. Unique, ascending, never reused. */
  version: number;
  /** The day the change shipped, YYYY-MM-DD. For people reading this file. */
  date: string;
  kind: 'auto' | 'action';
  /** The feed modes it concerns. */
  feedTypes: FeedType[];
  /** A short name for the change, such as "Publisher roles". */
  title: string;
  /** 'action': what the artist can do now. 'auto': what MSP now does for them. */
  what: string;
  /** What the version does to the feed, for artists, one sentence or two a line. Tags in angle brackets. */
  inFeed: string[];
  /** What changed in the feed after this version shipped, with no number of its own. */
  later?: string[];
  /** 'action' only: the id of the element the button shows. */
  target?: string;
  /** 'action' only: the button text; "Show me" when left out. */
  actionLabel?: string;
  /** False when this feed already has what the entry asks for. */
  applies?: (feed: Album | PublisherFeed) => boolean;
  /** 'action' only: show it only while Beta Features are on. */
  beta?: boolean;
}

export const FEED_UPDATES: FeedUpdate[] = [
  {
    version: 1,
    date: '2026-12-18',
    kind: 'auto',
    feedTypes: ['album', 'video', 'publisher'],
    title: 'Feed format number',
    what: 'MSP writes its feed format number in the <generator> tag, so it can tell you what is new the next time you open the feed.',
    inFeed: ['<generator> now says which version of the feed this is.'],
  },
  {
    version: 2,
    date: '2026-12-20',
    kind: 'action',
    feedTypes: ['album', 'video', 'publisher'],
    title: 'Location',
    what: 'You can add where you are based or where you made this music, so listeners can find music from near them.',
    inFeed: ['New tag <podcast:location>: where you are based or where you made the music, and a place the music is about. It can hold the point on the map and the country.'],
    later: [
      'A new song gets the date of the day you add it, in <pubDate>. The track number in <podcast:episode> sets the order of an album, not the date.',
      'A song keeps its number in <podcast:episode> when you remove another song.',
      'A song keeps the payment details of its own payees in <podcast:value>, when only those differ from the album.',
      'A payee that comes from a Nostr Music album keeps their Lightning address in <podcast:value>.',
      'A feed from another tool with extra tags stays readable in strict apps: <rss> names the source of each kind of tag.',
    ],
    target: 'field-location',
    actionLabel: 'Add a location',
    applies: feed => !(feed.locations?.length),
  },
  {
    version: 3,
    date: '2026-12-28',
    kind: 'auto',
    feedTypes: ['album', 'video', 'publisher'],
    title: '1 sat as the default suggested payment',
    what: 'MSP suggests 1 sat to the apps that play your music, not about 3,333 sats. Any other amount in your feed stays as it is.',
    inFeed: [
      'The payment that <podcast:value> suggests to a listener is now 1 sat, the lowest amount. It was about 3,333 sats.',
      'A feed that still suggests the old amount gets 1 sat the next time MSP saves it. Any other amount stays as it is.',
    ],
  },
];
