# Feed updates: the format stamp and the "what is new" banner

Read this before you change how MSP writes a feed, or ship a feature that a returning artist should hear about.

The list for people, with every tag MSP supports and what each version added: [docs/feed-versions.md](../feed-versions.md). `public/llms.txt` holds the same lists.

## What it does

- Every feed MSP saves names its feed format in `<generator>`: `MSP 2.0 - Music Side Project Studio (feed format N)`. `N` is the highest `version` in `src/data/feedUpdates.ts` (`FEED_FORMAT_VERSION`, `MSP_GENERATOR` in `src/utils/feedFormat.ts`). New feeds start at the current format (`createEmpty*`).
- When the feed on screen is older, `FeedUpdatesBanner` (under the header, beside `BetaBanner`, in `App.tsx`) lists the `action` entries with a higher version, each with a "Show me" button. `auto` entries never show the banner by themselves; when a banner shows anyway, one quiet line names them. "Got it" stores the current format for that feed (`localStorage` `msp2-feed-updates-seen`, keyed `<feedType>:<podcastGuid>`), so the banner returns only when a newer entry ships.
- `readFeedFormat()` decides which feeds get it: a `<generator>` that starts with `MSP 2.0` is MSP's; with no `(feed format N)` it is format 0 (made before the stamp, which went live on 2026-12-18), so it sees every entry. Any other generator, or none, is another tool's and sees nothing (Chad, 2026-12-10: a feed from another tool is a new MSP artist).
- `readFeedFormat()` takes `unknown` and reads a `generator` that is not text as "not MSP": `storage.ts` does not clean that field in a stored draft, and a throw in the banner blanks the whole app (no error boundary). Pin: `feedFormat.test.ts`.
- Where the feed comes from does not matter: an import (URL, file, paste, hosted, Nostr), a template, or the localStorage draft of a returning artist. All of them keep the feed's own `generator` in state. A draft started blank before the stamp has the old unstamped text, so its artist counts as returning.

## The two kinds of entry (Chad, 2026-12-10)

- **`auto`**: MSP now lays the feed out differently and needs nothing from the artist. The generator does it on the next save. Add an entry only so the format number moves; it never shows a banner by itself.
- **`action`**: MSP can take new info, or has a new feature. The banner says "you can do this now", and the button opens, scrolls to, focuses and highlights the element with the entry's `target` id (`revealFeedField()`; it opens a collapsed `Section` around or at the target).

## Adding an entry

1. Append to `FEED_UPDATES` with `version` = last + 1 and today's `date`. Never edit the version of an entry that has shipped, and never reuse one: feeds out there carry it.
2. For `action`: set `target` to an element id. Every editor `Section` has one (`section-info`, `section-artwork`, `section-credits`, `section-value`, `section-funding`, `section-publisher-feed`, `section-tracks`; publisher mode: `section-publisher-info`, `section-publisher-artwork`, `section-publisher-funding`, `section-publisher-value`, `section-catalog-feeds`). For a single field, add `id="..."` to it. `feedFormat.test.ts` fails when no component renders the id.
3. Add `applies(feed)` when a feed can already have what the entry asks for, so an artist who filled it in stops seeing it.
4. A beta feature gets no entry (Chad, 2026-12-28: the lists hold the main version only). When it moves into the main version, it gets its own new version at that time. `beta: true` still works in the banner code, but `feedTags.test.ts` refuses an entry that has it.
5. Write `title` and `what` for the artist, not for developers: what they can do now, in one sentence.
6. Write `inFeed`: what the version does to the tags, for the lists below. Then make the lists again, in the same PR.

## The lists for people: tags and versions

`docs/feed-versions.md` (the whole page) and two parts of `public/llms.txt` are made from `src/data/feedTags.ts` and `src/data/feedUpdates.ts`. Never edit them by hand. After a change to the data, run `npx vitest run src/data/feedTags.test.ts -u` and read the diff.

- **Each new version adds its section in the same PR.** A version that is not on the page fails `feedTags.test.ts`.
- **A new tag** goes into `FEED_TAGS`, with `since` = the version that adds it, and that version's `inFeed` names the tag. The test reads every tag out of `xmlGenerator.ts` and fails on one that is in no list. It also makes a full feed of each type, and compares where each tag stands.
- **Beta stays out** (Chad, 2026-12-28). A tag that only a beta feature writes goes into `BETA_TAGS`, by name. When the feature moves into the main version, move the tag to `FEED_TAGS` and give it its own version. Of a tag that is partly beta (`rel` on `<podcast:remoteItem>`), list the tag and leave that part out.
- **A change to the feed with no new version** gets a line in `later` of the newest entry.
- `KEPT_TAGS` are examples of tags with no field that MSP writes back; the test sends them through an import and a save.

## Desktop App

`App.tsx` and `Editor.tsx` are deep forks, so the banner and the editor section ids do not reach the app through the sync; a port PR on the fork adds them. The stamp itself (`xmlGenerator.ts`, `feedFormat.ts`, `src/data/feedUpdates.ts`) syncs, so the app writes the same format number.
