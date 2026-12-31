# Person feeds in MSP — preliminary design note

Status: **preliminary, branch `person-feeds-plan` only, do not merge.** Written 2026-12-12, brought up
to date with `master` on 2026-12-31. #800 was read again that day: its text was last edited on
2026-12-09, so the form below still stands. A comment of 2026-12-13 supports that the linked feed may
be a person feed or a publisher feed, which this branch allows. The roles (`rel`) are still open there.

It follows podcast-namespace discussion
[#800](https://github.com/Podcastindex-org/podcast-namespace/discussions/800) (a proposal, not adopted)
and PR [#793](https://github.com/Podcastindex-org/podcast-namespace/pull/793) (`rel` on publisher
links, open). Chad holds major MSP changes until Music Index Studio shows its direction, and the tag
names can still change, so this is for test feeds only.

Sources read: #800 with its comments (to 2026-12-02), PR #793 with its comment, `person.md` and
`medium.md` in the namespace repo, and the guide "Person and publisher feeds, step by step" (musicindex
data of 2026-12-11; a draft "hybrid model", including its chapter 12 draft text).

## What #800 asks

1. A new medium, `person`: a feed that stands for one human. The channel describes the person
   (title, description, image, link, `atom:link rel="me"` profiles). Its `<podcast:remoteItem>`s list
   the feeds the person appears on: one per show they host, or one per episode (`itemGuid`) for a
   guest spot. No regular items.
2. Two optional attributes on `<podcast:person>`: `feedGuid` (the person feed's `podcast:guid`) and
   `feedUrl`. Apps resolve `feedGuid` first, as with `remoteItem`.
3. A credit is **confirmed** only when both sides agree: the show's credit has the person feed's
   `feedGuid`, and the person feed lists that show (or that `itemGuid`).
4. Roles stay on the show side only.
5. With no person feed, apps fall back to a name search (`/search/byperson`), shown as a search, not
   a profile.

## The model this branch builds toward: musicindex's hybrid model

Chad (2026-12-12): "I'm kind of in line with what music index is doing where I think combining the
person and publisher is a good idea." So the branch follows the guide's hybrid model, not #800 alone:

- **Publisher feeds** for an artist, a band or a label (medium `publisher`, in the spec today). A
  band's publisher feed **names its members** as `<podcast:person feedGuid="…">` in its channel.
- **Person feeds** (medium `person`, #800) only for a credited human with credits on releases of others.
- **A name only** for everyone else. That is valid, not an error.
- **The money stays in the release.** The album's `podcast:value` alone sets who is paid. A link
  never changes a split.

### Where this goes beyond #800 as written

Each item below is in the guide's draft, not in #800. Each is marked **[beyond #800]** where the
code uses it.

| Point | #800 | This branch |
|---|---|---|
| Target of `feedGuid` on a credit ("Rule 1") | a person feed | a person feed **or a publisher feed** (a band, a stage name). The lookup accepts both mediums, and the UI says so. |
| Band members | not covered | a publisher feed can carry `<podcast:person feedGuid>` for each member (new "People / Band Members" section) |
| Role on the person feed's side | roles stay on the show side | optional `role` and `group` on the person feed's `remoteItem`, written only when set |
| `rel` on a person feed's link to a band | not covered | the existing role picker takes any token, so `rel="member"` or `rel="performs-as"` can be typed; MSP does not offer them as fixed choices yet |

## What this branch does

1. **`feedGuid` and `feedUrl` on each credit.** `Person` has two optional fields
   (`src/types/feed.ts`). The parser reads them on channel and item credits, the generator writes them
   only when set (escaped, trimmed), and a stored draft with a non-text value loads without them
   (`storage.ts`). Two same-name credits that point to different feeds stay two people (the merge key
   now includes both fields: the "John Fletcher" case of the guide).
2. **An item credit that differs from the channel only by its person feed is kept.**
   `arePersonsEqual` now compares `feedGuid` and `feedUrl`, so the import sets `overridePersons` and the
   save writes the item credits. Before, the save would delete the item's link. (It still ignores
   `href`, `img` and `npub`; that gap is older than this branch and left alone so the corpus snapshot
   does not move.)
3. **Find GUID.** Each credit gets "Person feed URL" with a "Find GUID" button, and "Person feed GUID"
   (album credits, track credits, publisher people). Find reads the GUID from the feed itself first
   (`readFeedIdentity` in `src/utils/feedIdentity.ts`, the reader of the publisher GUID from #262), because a new person feed is often not in Podcast Index
   yet; Podcast Index (`lookupPublisherFeed`) is the fallback. It warns when the feed's medium is not
   `person` or `publisher`. No new `/api` call (`src/utils/personFeedLookup.ts`).
4. **People in publisher feeds.** MSP kept a publisher feed's channel `<podcast:person>` tags on
   import but had no editor for them. The new section edits them: a band names its members, each with
   a person feed.
5. **Person feeds.** The publisher editor gets a beta "Feed kind": Publisher or Person. A person feed
   is the publisher shape with `<podcast:medium>person</podcast:medium>`. An imported feed with medium
   `person` (for example David Marzal's test feed from #800) now opens there and saves as `person`;
   before, by the code (`isPublisherFeed` accepted only `publisher`), it opened as an album with no
   tracks (not tried in a browser). For a person feed, each catalog row also takes a
   Track GUID (`itemGuid`: one track instead of the whole release) and the credited role and group.
   `atom:link rel="me"` lines pass through unchanged.
   The publish step, the "add podcast:publisher to your albums" reminder, the catalog download (it
   stamps `<podcast:publisher>` into each album) and the link-back check are hidden for a person
   feed: they write or read the publisher half, which is the wrong half for a person.
6. **Not hosted, not announced.** `src/utils/personFeedGuard.ts` is the one list of what MSP refuses for
   medium `person`. The Save modal does not offer Host on MSP, Submit to PodcastIndex, Blossom or nsite,
   says why, and refuses them again at the press. The toolbar's Podping dialog says the same and its
   button is off. Local Storage, Download, Copy and the Nostr backup stay. The server has no such rule:
   this stops an accident, not a person who calls the API.
7. **Import check.** `inspectFeedXml` reads a person feed as the publisher shape. Before, it said that
   MSP writes the medium `music` on save, which is not true for a feed that opens as a person feed.
8. **Beta.** Every new field is behind Show Beta Features, with the Beta tag, and is listed in
   `BETA_FEATURES`. A value a feed already has is always shown.

Tests: `src/utils/personFeeds.test.ts` (round trips of all of the above, the Marzal fixture, the lookup).
Browser (desktop width, 1280 px, dev server): album import → credit fields → View Feed; Find GUID on
Marzal's live feed; Beta off; person feed import → Feed kind, Track GUID, role → View Feed; switch to
Publisher → add a member → View Feed. No request but GET went to `/api`.

## Choices #800 does not settle (open)

- **Open: may a credit point to a publisher feed?** This branch says yes (guide Rule 1). #800 says
  "person feed". If the namespace says no, the lookup warning should change, not the data model.
- **Open: does a person feed's `remoteItem` carry a role?** #800 says no. The draft says optional, and
  a role is confirmed only when both sides state the same one. MSP writes it only when typed.
- **Open: the `rel` values for person-to-band links** (`member`, `performs-as`, `owner` in the draft).
  They must agree with PR #793's token list, which is still open.
- **Open: channel versus item credits.** Note for a comparison with other test feeds: a re-save in MSP
  **removes item credits that repeat the channel list exactly** (same names, roles, `feedGuid` and
  `feedUrl`), because MSP writes item credits only on override. A feed that repeats the band members
  on each item, as the guide asks, comes back without them. Under `person.md` the meaning is the same;
  under the guide's advice it is not.
- **Open: channel versus item credits (spec).** `person.md` says item people replace channel people. The
  guide asks tools to repeat the band members on each item. MSP writes item credits only when a track
  overrides the album list; with no override the channel list applies to each track, which equals a
  repeat under `person.md`. MSP does not repeat them in the XML. Decide before this leaves the branch.
- **Open: confirmation of the role.** Exact match, or taxonomy groups?
- **Open: a person feed that moves.** The GUID stays the identity, as for other feeds.

## Where a person feed lives

Chad (2026-12-12): "the biggest issue with this is gonna be where the person tag lives which I guess
currently it's you're hosting company or you host it yourself which I guess is also similar to how the
publisher works so maybe that's not that big of an issue".

Yes: a person feed is a small XML file with a stable GUID, the same as a publisher feed. It can live:

- **Self-hosted** — Download it from MSP and put it on any static host (the R2 guide works). This is
  the path for test feeds now.
- **On the artist's host** — no large host writes person credits today (the guide: 0 credits in
  Wavlake, Fountain and RSS Blue feeds), so this needs a host to adopt it.
- **On MSP hosting** — technically the same code path as a hosted publisher feed. **Not for now:**
  the save would podping it with medium `person`, which podping does not define, and would notify
  Podcast Index of a medium it does not index. Use Download for test feeds. The guard (point 6 above)
  blocks it. A publisher feed that MSP already hosts and that is then switched to Person keeps its
  hosted file as it was: the guard only stops new saves to it.

The address matters less than the GUID: a credit names `feedGuid` first, and `feedUrl` is a hint.

## Test feeds with HeyCitizen

Chad (2026-12-12): HeyCitizen is adding these tags to his test feeds; Chad can make a test feed and
"compare notes". With Show Beta Features on, MSP can produce all four parts:

1. An album with a credit that has a person feed (Credits / Persons → Person feed URL → Find GUID).
2. A band publisher feed that names its members (Publisher → People / Band Members).
3. A person feed (Publisher → Feed kind: Person), listing the album, or one track by Track GUID,
   with the credited role.
4. Download each file and host it; then compare the XML with HeyCitizen's.

## Left out on purpose

- **A credit check from the person side.** An app or MSP could read each listed album and say whether
  its `<podcast:person>` names this person feed's GUID ("confirmed" / "claim"). Not built; the
  publisher link-back check is hidden for person feeds instead. A good next step once the names settle.
- **Look up a GUID to find the URL** (the other direction). Find goes URL → GUID only.
- **Wallet lookup from a person feed** when writing a split (guide section 9: a lookup at write time,
  the split stays the record). Not built.
- **Offering new credits to the person** ("The album credits you as guitarist. Add it to your
  feed?"). Needs an index of credits; not built.
- **Hosting, podping and Podcast Index submit of person feeds** (see above).
- **Nostr music events.** Credits go to Nostr as a text list (`nostrSync.ts`); the person feed is not
  carried there.
- **The Desktop App.** Nothing is ported; several touched files have diverged there.

## Known limits in the code

- Find GUID writes the result into the credit by its list index after an `await`. Credits cannot be
  reordered, but a credit removed above it during the lookup would shift the index. Acceptable for a
  test-feed branch; fix with stable person ids before a merge.
- A person feed reuses the publisher editor's catalog section as is: its intro text ("All catalog feeds
  must be in the Podcast Index…"), its search, and the "This publisher is" role picker still speak of
  a publisher. The role picker writes `rel`, which is right for a person-to-band link (`member`) and
  meaningless on a plain credit row. Words only; change them if this leaves the branch.
- Dev server: `/api/*` goes to production. Find GUID is a read (proxy-feed or pisearch GET) and is
  safe there. Do not Host, Submit or Podping from a local test.
