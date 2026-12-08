# Move tour: a guided move inside MSP

Date: 2026-12-06. Status: draft for Chad's approval. Builds on `2026-12-06-move-guide-design.md` (the static `/move` page, PR #206, approach C there).

## Phase 1: one working example, private (Chad, 2026-12-06)

Chad: "I was going too broad ... I think I need to just build one example. And then figure out what I'm gonna do. So I want this to live on musicsideproject.com/move. But add the same Nostr gate to it so that only I can log in to view it, until we get it done. And I'm fine with using the Wavlake wording and everything, because we might just have to do that." Also: "let's set it up for a user that's leaving Wavlake to host their own stuff."

**What gets built.** One path: an artist leaves Wavlake. They paste their Wavlake album feed address, MSP imports it (every GUID kept), a guide panel names what is Wavlake's and must change, and they host audio, art and the feed file on their own host and shut down the Wavlake copy.

**Where it lives.** `musicsideproject.com/move` is an app route, like `/charts` and `/admin`: `App.tsx` renders `ThemeProvider`, `ExperimentalProvider`, `NostrProvider`, a gate, and then `FeedProvider` with the normal editor in "move mode". `vercel.json` rewrites `/move` to `/` (as `/charts` does). The static `public/move/index.html`, its rewrite to `/move/index.html` and `src/utils/movePage.test.ts` go away; their wording moves into the panel. No URL parameters and no hand-off are needed, because the start screen is inside the same app.

**The gate.** Same as `/charts` and `/admin`: the visitor signs in with Nostr; the server decides whether that key is an admin (`MSP_ADMIN_PUBKEYS`, hex). Anyone else sees "This page is private for now" and the sign-in button, and nothing of the tour. The builder reuses the existing admin check if one fits; a new endpoint would carry `Cache-Control: private, no-store` and goes through the security reviewer. Honest limit, to be stated in the PR: the tour's code is in the public bundle, so the gate hides the page from visitors and does not hide the code. There is no secret behind it: the feed is fetched at the visitor's own request. Removing the gate later is one line.

**Find your album (Chad, 2026-12-06).** A Wavlake artist is already in Podcast Index and may not know their feed address. So screen 1 starts with a search box: the artist types the name of an album, MSP calls the existing `/api/pisearch?q=<text>` (a Podcast Index text search that returns id, title, podcastGuid, url, image and medium), and the screen lists the music feeds whose address is a Wavlake feed (`wavlake.com/feed/music/<guid>`), with a way to show all results. A result that is already hosted by MSP (address under `/api/hosted/`) is marked "already on MSP", because moving it again would create a second feed with the same GUID. Pasting a feed address stays as a second way in.

**Their other releases, kept handy.** When the artist picks an album, MSP reads that album feed's publisher link (in the channel: `<podcast:remoteItem medium="publisher" feedGuid="..." feedUrl="https://wavlake.com/feed/artist/<guid>">`) and fetches the artist feed it names. That feed lists every album of the artist as `<podcast:remoteItem medium="music" feedGuid feedUrl>`. MSP shows them as "Your other releases", each with its feed address ready, so the artist can move them one after another. Phase 1 moves one release at a time; the list is only a handy queue. If the album has no publisher link, or the fetch fails, the list is simply not shown. Fetches use the existing safe feed fetch (`/api/proxy-feed`), never a new plain `fetch` to another host.

Checked by hand on 2026-12-06 with read-only requests: a search for "Strange Love" returned the Wavlake album `wavlake.com/feed/music/8460275a-b474-4483-9225-9d23fee191b2` and the MSP-hosted copies of the same releases; the album `a82acc2f-3440-491c-94c2-d27bebf6cfe6` ("Live At Rockpile") carries the publisher link above to `wavlake.com/feed/artist/19a8b788-e37a-4ebd-8f87-bedd88425a27`, and that feed lists 3 albums, each with its `feedUrl`. Album titles for the list are not in the artist feed: the builder reads each album feed's title, or searches by GUID, and caps the number of fetches.

**Screen 1 (in the app, behind the gate).** "Leaving Wavlake?": the search above, or a field for the Wavlake feed address, and the question "Do you have a website?" (yes: host everything there; no: the list of places to host from the first design, set up and owned by the artist). One button runs the import. If the feed does not look like a Wavlake feed, the tour says so and goes on with general wording. A publisher feed gets a plain message and the normal Import.

**The guide panel names Wavlake.** Wavlake's feed shape (from `research/wavlake-move.md`, to be verified on a real feed): a payment recipient that is Wavlake's node with custom key `16180339`, audio on Wavlake's CDN behind an OP3 prefix, a publisher link to the artist's Wavlake page, `itunes:owner` contact `contact@wavlake.com`. Each step says which of these it found: "This payment recipient is Wavlake's node. Replace it with your own." The OP3 prefix is a stats service, not Wavlake: whether to keep it is a builder decision to verify. How an artist deletes a release on Wavlake is not verified: the last step says "take it down in Wavlake's own settings" and no more.

**Phase 1 does not include:** the mirroring path, the fresh-single path, publisher feeds, a public release, a link from the normal app, and the Desktop App port (owed when it goes public, because `App.tsx` is a diverged file).

**PR route.** It is a UI change, so it goes to `ui-batch`. The static-page PR #206 (draft, `hold`) is superseded by this. What happens to #206 is Chad's call (retarget it, or close it and start a clean branch from `master`); an agent does not release or change a held PR by itself.

## Intent

An artist who has a release on one host and wants it on Music Side Project Studio (MSP) goes to `/move`, answers a few questions, and lands in MSP with their feed already loaded and a guide that walks them through each change, one step at a time. Chad (2026-12-06): "all the steps that I'm showing people here to do, I kind of want to guide them through it in a way." The static page shows the steps as text; it loads nothing, and Chad said it is "still like the wall of text with two questions".

Why now: Wavlake is changing its business model, and artists may move. Chad wants them to keep their feed GUID and item GUIDs, make no duplicates, and keep the legacy of MSP as a place for genuine artists.

## Goals

- From `/move` to a loaded feed in MSP in a few taps, with no typing except the old feed address.
- Each step of the old guide becomes a guided step in MSP: it says what to do, takes the artist to the field, and shows it done when the feed shows the change.
- All three paths work: moving everything (keep every GUID), mirroring (new GUIDs, the old one stays), and a fresh single (blank feed, new GUIDs, nothing to import).
- The artist always sees which of their own things still point at the old host, without MSP naming the host.
- Works on a phone.

## Non-goals

- Publisher feeds (Wavlake's artist page feed). A publisher feed gets a plain message and the normal Import; Chad: not a worry now.
- Hosting audio or art. The artist brings their own host (Chad does not host files).
- Proof that the artist owns the feed. Accepted gap (see the first design doc).
- Making Podcast Index merge or drop the old row.

## Anti-goals (a failure even if it works)

- MSP offers or points to free anonymous upload (Chad: spam and AI uploads, keep the name for genuine artists). The guide lists only places the artist sets up and owns.
- (Dropped on 2026-12-06: the Phase 1 tour may name Wavlake. The public static page that avoided host names is replaced.)
- A change to how feeds are parsed or written. The tour must use `handleImport` / `handleTemplateImport` and the normal Save paths; the import-then-save round trip is the area that has broken most (see CLAUDE.md "Hot spots").
- The guide blocks anything. Like the Feed check, it only advises.
- A visible link from the normal app to the tour. It stays hidden until Chad releases it.

## The flow

1. **`/move` entry (the later, public flow; Phase 1 replaces it with the in-app screen 1 above).** It becomes a short stepper, one question per screen, in this order (Chad, 2026-12-06: "they would say if they're moving or keeping it or deleting the old stuff, and then let us know if they have a website or not, and then they paste in their Wavlake RSS feed"): (1) what are you doing: **moving everything** (the old catalog comes down and MSP takes over), **mirroring** what is already hosted elsewhere here to try MSP (the old one stays up), or **trying a fresh feed** with a new single that is not hosted anywhere (Chad, 2026-12-06); (2) do you have a website; (3) paste the address of the old feed (skipped for a fresh single). Question 2 decides the hosting advice: with a website, "host the files there" and the three address checks; without one, the list of places to host from the first design (own paid plan or an account the artist makes; never a free upload that MSP offers). The last screen has one button, "Open in MSP". The page sends no request and stores nothing; it only navigates to `/?move=moving|mirror|new&feed=<encoded address>` (no `feed` for `new`), and may keep the website answer in the address as `site=yes|no`. With JavaScript off the old text page remains.
2. **MSP start.** For `new`, MSP starts a blank feed (the existing Start Blank) and opens the guide with the fresh-single steps below; nothing is fetched. Otherwise, on first render, MSP reads `move` and `feed`, removes both from the address bar (`history.replaceState`), and runs one import: fetch with the existing `fetchFeedFromUrl` (through `/api/proxy-feed`), then `handleImport(xml, url)` for moving or `handleTemplateImport(xml)` for mirroring. A publisher feed stops here with the message above. A fetch or parse error opens Import prefilled with the address and the existing error text; the guide still opens after a good retry.
3. **Overwrite check.** If the browser already holds a feed with changes, MSP asks first (the existing `ConfirmModal`), because import replaces the feed on screen.
4. **The Move guide panel** opens at the top of the editor, beside the Feed check (which still opens as today). It shows "Moving your release: 3 of 6 steps done" and expands the first step not done. Each step has a short text, a "Show me" button that scrolls to and focuses the field or section, and "Mark done" for what MSP cannot see.

Sketch (phone):

```
Moving your release        3 of 6
[x] 1 Keep the same GUIDs
[x] 2 Your own payment address
[ ] 3 Remove old-host links   <- open
     Website link, owner email, publisher link still
     match the old feed.        [Show me]
[ ] 4 Your own audio and cover addresses
[ ] 5 Save and host
[ ] 6 Take the old release down, then check
```

## The steps and how each knows it is done

The guide keeps a snapshot of the source feed taken at import (feed GUID, track GUIDs, value recipients, website link, owner email, publisher link, audio and cover hostnames). Steps compare the current feed with it. All of this is derived; nothing is stored except the path and the "Mark done" ticks, which live in the browser session only.

| Step | Moving | Both places | Done when |
|---|---|---|---|
| 1 Identity | Keep every GUID. Warn if the feed GUID or a track GUID changed. | Make sure GUIDs are new. | Moving: current GUIDs equal the snapshot. Both: none equal it. |
| 2 Payment | Put your own payment address in the album and in each track with its own block. | same | No recipient equals one of the source's (address and custom key), and at least one recipient remains. |
| 3 Old-host links | Remove the publisher link, owner email, website link that came from the old feed. | same | Each of the three differs from the snapshot or is empty. |
| 4 Audio and cover | Replace each audio and cover address with your own host. | same | No audio or cover address has a hostname seen in the snapshot, and the existing link check reports none broken. "Mark done" covers an artist who legitimately keeps the same domain. |
| 5 Save and host | Save → Download XML, upload next to your audio, then Save → Submit to PodcastIndex; or Save → Host on MSP. | same | Hosted save succeeded (existing result in the Save modal); otherwise "Mark done". |
| 6 After | Take the old release down, or ask the old host. Until then Podcast Index lists two feeds with one GUID. Check the result; a "lookalike" label is not a merge. | Leave the old release. | "Mark done" only. |

The text of each step comes from the static page, so the two never disagree.

**Fresh single.** Steps 1 and 3 do not apply: the blank feed already has new GUIDs and no old links. The panel shows: payment address (2), your own audio and cover addresses (4; MSP starts with none, so "done" is a link check with no broken link), save and host (5), and a shorter 6: "Check the release in Podcast Index and in an app". The word "move" is not used for this path.

**Mirroring** differs from "both places" in the first design only by name; the steps are the same (new GUIDs, leave the old release alone).

## Constraints

- **UI change.** It goes through `ui-batch` (Chad tests and merges the batch). The review gate routes `App.tsx` and `Editor.tsx` to security and ui.
- **Desktop App fork.** `App.tsx` is a diverged file, so the mount point needs a port PR. Put the logic in new files (`src/components/MoveGuidePanel.tsx`, `src/utils/moveGuide.ts`) and copy them byte-identically to the fork; keep `feedStore.tsx` untouched if possible (the fork diverged on it). Because the packaged app has no same-origin `/api`, the start-up fetch must use the existing import path that already works there, not a new plain `fetch('/api/…')`.
- **No new network calls** except the one existing feed fetch the artist asked for. The entry page sends none.
- Phase 1 may name Wavlake in the panel copy. Detection of what is Wavlake's must come from the feed's own values, checked on a real Wavlake feed, never guessed.
- **The feed's GUIDs are never changed by the guide.** Only the artist's press changes a track GUID (rule in CLAUDE.md).
- STE-style short copy, phone layout (390 and 320 px, touch targets 24 px or more), keyboard reachable, dark and light.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| **A. Guide panel in the full editor (chosen)** | New panel beside the Feed check; steps derived from the feed. | Reuses import, Feed check, link check, Save. Small new code, safe round trip. The artist sees the full editor, which is less simple. |
| B. Stripped-down editor | A second editor with only the fields to change. | Nicer for a beginner, but a second editor to keep in step with the first, in the area that has regressed most, plus a Desktop port of more code. |
| C. Static page only | What exists now. | Cheap; loads nothing; Chad rejected it as a wall of text. |

Entry handoff, three ways: **URL parameters (chosen)**: no storage, no server, survives a reload only until stripped, public feed address only. `sessionStorage`: the entry page would store data, against its design. Ask for the address again inside MSP: a second question, and it breaks the "tour" feel.

## Not solved here

- Ownership proof for an imported feed (accepted).
- Podcast Index keeps one row per feed address, so the old row stays until it dies; the guide says so (step 6).
- Whether Wavlake's terms allow this use (no clause found; see `research/wavlake-move.md`).
- Music Index Studio is working on its own publisher-feed flow; not tied to this.

## Left to the builder

Names, exact copy, the anchors that "Show me" scrolls to, the snapshot's exact shape, how the panel remembers "Mark done" for the session, the empty/error states, and the test fixtures. Tests: pure functions for the step state and for reading the `move` parameters; a browser run of the whole flow on a phone-size window against a real public feed fetch (read only), with the Host and Podcast Index buttons not pressed.

## Decisions by Chad (2026-12-06)

- **Publisher feeds are skipped for now** ("I don't have a good solution, just skip those"). The tour shows a plain message that publisher feeds are not covered yet. It is not an error, and it does not try to convert one.
- **"Mark done" stays** for the steps that MSP cannot see ("it would kind of help").
- **The core idea:** an artist who already has a feed imports the old feed, and the tour tells them what must change to move it from the current host to the new one. The guide panel does exactly this; each step names what in the imported feed still points at the old host.

## Decisions by Chad, continued (2026-12-06)

- Phase 1 is one example: leaving Wavlake. It lives at `/move`, behind the Nostr admin gate, until it is done. The Wavlake name may be used.

## Status: parked (Chad, 2026-12-08)

Chad: "we got a good bit of work done with this new MSP guide, and I'm not sure where I want to go with it next". The branch `feat/move-tour` is pushed (40 commits on `master`, head 3705459). No PR is open for it; draft #206 (the static page) stays on hold, and Chad closes it.

What is built, all behind `import.meta.env.DEV` (local dev server only, no `/move` rewrite in `vercel.json`, web only, no Desktop port):

- `/move` search page and host detection (Wavlake, Fountain, Epoch Radio, Podhome, RSS Blue, self-hosted; `?host=` forces one for demos).
- The checklist chips and guide panel over the real editor: GUIDs, old-host value rows and publisher links, keysend wallets with a Lightning-address suggestion, audio and cover addresses, a Save window that offers only what a move needs. No Host on MSP, Podping or Podcast Index submit from the tour.
- The "N to change" count with the Details button (28 px, like the chips) and Finished at the right end of the chip row (32 px).
- The Finished page, "Publish your feed" (`src/pages/MoveFinishPage.tsx`, `src/utils/moveFinish.ts`, 22 tests): 1 download the XML; 2 paste the new address and Check it (read-only fetch, same GUID, not on the old host, then every audio file and image loads, through the editor's preview probes); 3 Podcast Index and podping, shown but switched off; 4 the old and new addresses and "Copy a message for them" for the old host (301, `<itunes:new-feed-url>`, keep the old feed at least four weeks).

The tour only makes the new feed. Saving the file, uploading it and telling Podcast Index is the next phase (Chad, 2026-12-07).

Open when work resumes:

- How to run step 3: when Podcast Index and podping turn on, and how Podcast Index treats the same GUID at a new address (not verified).
- The finish page does not check image size or squareness.
- The progress and "could not be confirmed" lines are unit-tested only, not seen in a browser.
- The other first-page paths (mirroring a release that stays elsewhere, a fresh single).
- Public launch: the `/move` rewrites and the Nostr admin gate first.
- Mobile: MSP is not built for phones; a read-only mode on a phone is an idea only (Chad, 2026-12-06).
- A track-only value block: hoist it to the album or not (asked, no answer).
- The feed updater (`/update`) on the roadmap under To plan.
