// What POST /api/v1/build-feed takes: one schema for the check (readShape), for the answer
// to a GET, and for the words of a "missing" message. The feed rules are not here: they
// are the editor's own, in feedChecks.ts, applied by buildFeed.ts.
import { ARTWORK_MAX_PX, ARTWORK_MIN_PX } from './artworkSize.js';
import { MIN_PLAUSIBLE_MEDIA_BYTES } from './audioUtils.js';
import type { JsonSchema } from './jsonShape.js';

/** A larger album goes through the site. Every track can cost two requests to its host. */
export const MAX_TRACKS = 60;

const webAddress = (title: string, description: string): JsonSchema => ({ type: 'string', format: 'uri', maxLength: 2048, title, description });
const text = (title: string, maxLength: number, description: string): JsonSchema => ({ type: 'string', maxLength, title, description });
const guid = (title: string, description: string): JsonSchema => ({ type: ['string', 'null'], maxLength: 500, title, description });
const lightningAddress = (description: string): JsonSchema => ({ type: 'string', maxLength: 320, title: 'Lightning address', description });

const object = (title: string, required: readonly string[], properties: Record<string, JsonSchema>, description?: string): JsonSchema => ({
  type: 'object', title, ...(description ? { description } : {}), additionalProperties: false, required, properties
});

export const BUILD_FEED_SCHEMA: JsonSchema = object('The request', ['artist', 'album', 'tracks'], {
  artist: object('Artist', ['name'], {
    name: text('Artist name', 300, 'The name of the artist or band.'),
    email: text('Email', 320, 'A contact address. It is written into the feed, so everyone can read it.'),
    website: webAddress('Website', "The artist's website. RSS wants one; without it validators complain."),
    lightningAddress: lightningAddress('Where listeners send money, in the form name@example.com. Without it the feed takes no payments.'),
    photoUrl: webAddress('Photo', 'The web address of a square photo or logo, for the artist feed.'),
    bio: text('Bio', 10_000, 'A few sentences about the artist. The artist feed needs it.')
  }),
  album: object('Album', ['title', 'description', 'coverUrl', 'feedUrl', 'guid'], {
    title: text('Album title', 300, 'The name of the album.'),
    description: text('Album description', 10_000, 'A few sentences about the album.'),
    coverUrl: webAddress('Cover', `The web address of the album cover: a square JPG or PNG of ${ARTWORK_MIN_PX} to ${ARTWORK_MAX_PX} pixels.`),
    language: { type: 'string', maxLength: 35, pattern: '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$', title: 'Language', description: 'A language code, such as en, es or pt-BR. Without it: en.' },
    feedUrl: webAddress('Address of the album feed', 'The web address where the album feed will be online.'),
    artistFeedUrl: webAddress('Address of the artist feed', 'The web address where the artist feed will be online. With it MSP also builds the artist feed, which lists all albums.'),
    guid: guid('GUID of the album', 'Send null for a new album. For an album that has a feed, send the GUID of that feed.'),
    artistGuid: guid('GUID of the artist feed', 'Send null for a new artist feed. For an artist that has one, send the GUID of that feed.')
  }),
  otherAlbums: {
    type: 'array', maxItems: 100, title: 'Other albums',
    description: "The artist's other albums. They are listed in the artist feed.",
    items: object('Other album', ['guid', 'feedUrl'], {
      guid: text('GUID', 500, 'The GUID of that album, from its feed.'),
      feedUrl: webAddress('Feed address', 'The web address of the feed of that album.')
    })
  },
  splits: {
    type: 'array', maxItems: 20, title: 'Splits',
    description: 'Other people who get a part of each payment. Leave the artist out: the artist gets the rest. MSP 2.0 and Podcast Index get 1% each.',
    items: object('Split', ['name', 'lightningAddress', 'split'], {
      name: text('Name', 300, 'The name of the person.'),
      lightningAddress: lightningAddress('In the form name@example.com.'),
      split: { type: 'integer', minimum: 1, maximum: 100, title: 'Percent', description: 'A whole number.' }
    })
  },
  tracks: {
    type: 'array', minItems: 1, maxItems: MAX_TRACKS, title: 'List of songs', description: 'The songs, in the order of the album.',
    items: object('Song', ['title', 'mp3Url', 'guid', 'publishedAt'], {
      title: text('Title', 300, 'The name of the song.'),
      mp3Url: webAddress('Audio file', 'The web address of the MP3 file.'),
      lengthBytes: {
        type: 'integer', minimum: MIN_PLAUSIBLE_MEDIA_BYTES, maximum: 10_000_000_000, title: 'File size',
        description: 'The size of the file in bytes. Without it MSP reads the size from the host.'
      },
      durationSeconds: {
        type: 'number', minimum: 1, maximum: 86_400, title: 'Duration',
        description: 'The length of the song in seconds. Without it MSP reads the length from the MP3 file.'
      },
      guid: guid('GUID', 'Send null for a new song. For a song that has been in the feed before, send its GUID.'),
      publishedAt: {
        type: ['string', 'null'], maxLength: 40, title: 'Publish date',
        pattern: '^(19|20)\\d\\d-\\d\\d-\\d\\d(T\\d\\d:\\d\\d(:\\d\\d(\\.\\d+)?)?(Z|[+-]\\d\\d:\\d\\d))?$',
        description: 'Send null for a new song. For a song that has been in the feed before, send its date, such as 2026-12-21T19:30:00Z.'
      }
    })
  }
});

/** A request as it is after readShape: every part may be absent, because every mistake is reported at once. */
export interface BuildFeedDraft {
  artist?: { name?: string; email?: string; website?: string; lightningAddress?: string; photoUrl?: string; bio?: string };
  album?: {
    title?: string; description?: string; coverUrl?: string; language?: string;
    feedUrl?: string; artistFeedUrl?: string; guid?: string | null; artistGuid?: string | null;
  };
  otherAlbums?: { guid?: string; feedUrl?: string }[];
  splits?: { name?: string; lightningAddress?: string; split?: number }[];
  tracks?: {
    title?: string; mp3Url?: string; lengthBytes?: number; durationSeconds?: number;
    guid?: string | null; publishedAt?: string | null;
  }[];
}

/** Shown by a GET and in public/llms.txt. Invented names; llmsTxt.test.ts builds it. */
export const BUILD_FEED_EXAMPLE = {
  artist: {
    name: 'The Paper Lanterns',
    email: 'band@example.com',
    website: 'https://paperlanterns.example.com',
    lightningAddress: 'lanterns@example.com',
    photoUrl: 'https://paperlanterns.example.com/band.jpg',
    bio: 'Two sisters from a small harbor town who record in a boat shed.'
  },
  album: {
    title: 'Low Tide',
    description: 'Five days of songs, recorded in one autumn week.',
    coverUrl: 'https://paperlanterns.example.com/low-tide/cover.jpg',
    language: 'en',
    feedUrl: 'https://paperlanterns.example.com/low-tide.xml',
    artistFeedUrl: 'https://paperlanterns.example.com/artist.xml',
    guid: null,
    artistGuid: null
  },
  otherAlbums: [
    { guid: '3d2f8a16-5c0b-4e7a-9b1d-6f4e2c8a7053', feedUrl: 'https://paperlanterns.example.com/first-light.xml' }
  ],
  splits: [
    { name: 'Sam (drums)', lightningAddress: 'sam@example.com', split: 20 }
  ],
  tracks: [
    {
      title: 'Harbor Lights',
      mp3Url: 'https://paperlanterns.example.com/low-tide/01-harbor-lights.mp3',
      lengthBytes: 5242880,
      durationSeconds: 218,
      guid: null,
      publishedAt: null
    },
    {
      title: 'Salt on the Window',
      mp3Url: 'https://paperlanterns.example.com/low-tide/02-salt-on-the-window.mp3',
      lengthBytes: 4718592,
      durationSeconds: 196,
      guid: null,
      publishedAt: null
    }
  ]
};
