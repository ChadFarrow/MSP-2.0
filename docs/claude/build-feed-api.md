# The feed-building API (`/api/v1`, beta)

Read before changing `api/v1/`, `src/utils/buildFeed*.ts`, `src/utils/jsonShape.ts`, or a Save gate rule. The guide for callers is `public/llms.txt` ("Build a feed for a person"); this file is for the code.

- `POST /api/v1/build-feed`: JSON in, album feed XML and (with `album.artistFeedUrl`) artist feed XML out. Stores nothing, sends nothing on. `GET` gives the JSON Schema and one example.
- `POST /api/v1/published`: up to 10 feed URLs. Reads each feed, then takes the same way out as a hosted feed (`notifyPodcastIndex()` with the feed's medium). With `checkOnly: true` it stops before that: the answer has the title, the GUID and the build date that MSP found, so the person can say whether it is the right feed before a podping that nobody can take back.
- No key, no login, CORS `*`. Every refusal has one shape: `{ version, errors: [{ field, code, message }] }`.

## One source for each rule

| Part | Where the rule is |
| --- | --- |
| XML | `generateRssFeed()`, `generatePublisherRssFeed()` |
| What stops a feed | `getSaveBlockers(feed, 'publish')`, plus `url-scheme`, `url-whitespace` and `guid-duplicate`, which the editor only warns about on screen (`RAISED` in `buildFeed.ts`) |
| Warnings | `getShouldFixIssues()`, `linkIssues()` |
| Splits | `withRecipientAdded()` in `types/feed.ts`, the same function as the three reducers in `feedStore.tsx` |
| Shape of the request | `BUILD_FEED_SCHEMA` (`buildFeedRequest.ts`). `readShape()` checks with it, the GET shows it, and its descriptions are the "missing" messages |

- **A new Save gate rule needs a line in `ALBUM_FIELDS`, `ARTIST_FIELDS` or `TRACK_FIELDS`**, or its error has no field. When the rule needs a value that the request does not have, add the field to the schema, `BUILD_FEED_EXAMPLE` and `llms.txt` too (`llmsTxt.test.ts` keeps the last two equal). A new required field breaks callers: make it optional, or start `/api/v2`.
- **A new field with a web address goes into `webAddresses()`, one with a Lightning address into `lightningAddresses()`** (`buildFeed.ts`). Those two lists are the only check of an address, and the source of its field path. `buildFeed.test.ts` walks the schema and fails for one that is missing.
- `buildFeed.ts` is pure: sizes, durations and the clock come in as arguments. The calls to other hosts are in `api/_utils/outsideFacts.ts`.
- `api/` can import these modules only because every relative import in them has `.js`; see "Architecture" in `CLAUDE.md`.
- The optional fields are what a song or album can do without in the editor's form. `splits` and `credits` of a song replace those of the album (`overrideValue`, `overridePersons`), and `[]` for `splits` means the artist alone. The song's splits go through `buildSplits()` too, so the 1% + 1% rule is the same.
- A build holds only what is in the request. With no field: beta features (`BETA_FEATURES`), Listing, OP3, custom keys, node addresses, extra images of a song or of the artist feed. A rebuild of an editor feed loses them; `llms.txt` says so.

## GUIDs and dates

- `null` means new. A missing `guid` or `publishedAt` is an error, so a lost GUID is never replaced in silence.
- The caller keeps the state: the returned GUIDs and dates go into the next request, and the second build is then equal but for `lastBuildDate` (tested).
- The oldest song dates the album feed and the artist feed.
- `guid_in_use` asks Podcast Index about `album.guid` and `album.artistGuid` only.

## Files

`fileFacts.ts` reads the first 64 kB of an MP3 (again behind a large ID3 tag): a Xing/Info header gives the duration, else a constant bit rate over 8 frames and the file size. Anything else is an error that asks for `durationSeconds`; it never guesses. When the caller sends both values, MSP does not ask the host.

Pictures and Lightning addresses are read after the feed is right, and only for warnings. An album with art and splits for each song can need more than the 150 requests of a call: then the feed still comes, `not_all_checked` says that something was not looked at, and nothing unread is called broken (`OutsideCalls.hitLimit`).

## Abuse

Anyone can call these, so:

- Every request to a caller's URL goes through `OutsideCalls` (`outsideCalls.ts`): `safeFetchFollow` with its private-address check on each hop, ports 80 and 443 only, no login in the URL, 150 requests and 25 s for a build (30 and 20 s for `published`), 8 at once, and 600 an hour to one host for all callers. Redirects count. The exception is the site's own guard (`guardFeedSubmission()`), which `published` runs for an MSP feed: two more reads, on any port, as `pubnotify` does.
- The 600 an hour are for a host name. A caller can use them up for a host that many artists share, and then others get "could not read the size" on that server instance until the hour ends. Many names for one address get past it.
- An audio file that cannot be read gives one answer, whatever the reason. Bytes and final URLs of other hosts never reach the caller; a size, a duration, a picture size and "this Lightning address answers" do. `blocked_by_host` also gives the status 401, 403 or 429, because the artist needs it.
- **Never run the editor's parser (`parseRssFeed()`, or `createFeedXmlParser()`) on a stranger's file on the server.** A file of 1 MB can be built so that a parser does the same work again for each tag: many publishers (`addParty()`), many attributes, or one very long tag name (`fast-xml-parser`'s `jPath`). Each held the thread for more than 20 s, and no timer fires meanwhile. `published` uses a parser with these off, refuses a DOCTYPE anywhere in the file, and runs it under `node:vm`'s `timeout`, so one call reads XML for 2 s in all, whatever the file does.
- The title and the GUID in the answer of `published` are text of the file, cut at 300 characters, and only of a feed that passed the checks below.
- `published` sends only for well-formed XML with an MSP generator, a title, a GUID and the medium `music`, `video` or `publisher`, and once in 5 minutes for one URL.
- **All limits count per server instance** (`rateLimiter.ts`), so many callers or a cold start get more. A shared store is a later step.
- Known and accepted: the generator tag can be forged, so `published` can announce any feed that copies it, as the public `pubnotify` and `podping` can today. The DNS answer can change between the check and the request, as everywhere in `safeFetch.ts`.

`vercel.json`: `published.ts` has 180 s, which must stay above `HOSTED_FEED_SETTLE_MS` plus its reads; `build-feed.ts` has 60 s.

Tests: `src/utils/buildFeed.test.ts` (rules), `api/v1/*.test.ts` (endpoints, abuse limits), `api/importGraph.test.ts`, `src/llmsTxt.test.ts`. No test may call `/published` on the live site: it sends a real podping.
