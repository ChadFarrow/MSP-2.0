# Studio's way: parity with Music Index Studio

Branch `compare/studios-way` rebuilds, in MSP's own code, what Music Index Studio
(MSI, `InTheMorning/musicindex-studio`) does for hosting. It exists so Chad can
compare it with MSP's own hosting plans and keep code ready while he waits to see
where Studio goes (Chad, 2026-12-17). **It is not for `master`**: no PR, no merge,
unless Chad asks.

- **MSI version matched: `v0.1.0-rc.41`** (pre-release, 2026-12-17, tag `v0.1.0-rc.41`).
- **Source of the behaviour:** the rc.41 release notes, Studio's three public artist
  guides (copies in `~/Vibe/agent-dispatcher/handoffs/msi-guides-2026-12-06/`), and the
  sandbox comparison of rc.37 (`~/Vibe/agent-dispatcher/handoffs/msi-vs-msp-2026-12-07.md`).
- **License:** MSI is AGPL-3.0, MSP is MIT. This branch copies behaviour and layout
  only. No MSI code or text was read into or copied into it. Do not open the MSI
  source to "check" a detail: work from release notes and guides, and decide MSP's
  own answer where they are silent (each such call is listed below).

## How to bring the branch up to a new MSI release

1. `gh release list -R InTheMorning/musicindex-studio -L 5`, then
   `gh release view <tag> -R InTheMorning/musicindex-studio` (read only; never write there).
2. Compare its notes with the tables below. Each hosting change becomes a row.
3. `git fetch && git merge origin/master` on this branch first (no rebase: the branch is
   pushed), then build the change in the files named in "Where the code is".
4. Update "MSI version matched" and the tables in this file in the same commit.

## Where the code is

Everything is new files, so a merge of `master` rarely conflicts:

- `src/utils/studio/` — pure logic with tests: `layout.ts` (folders, short names,
  layout detection), `addTracks.ts` (which dropped file is which track), `hostFees.ts`
  (the fee row), `fileHosts.ts` (hosts and placements in localStorage), `feedOutput.ts`
  (the written feed, the pointer file, the address rewrite), `moves.ts` (a folder or
  address change as a plan), `zip.ts` (a store-only zip writer, no dependency).

## What works like Studio

| Studio rc.41 | MSP on this branch | Status |
|---|---|---|
| New host starts with "A folder for each artist"; feed at `artist/album/album.xml` | `layout.ts` `feedFilePath('artist', …)`; also "A folder for each release" | core done |
| Short names: `01-first-song.mp3`, `cover.jpg`; a file on the host keeps its name | `audioFileName`, `coverFileName`, `planAddedFiles` keeps a placed name | core done |
| A replaced file stays in the folder of the file it replaces | `replacedFilePath`, used by `planAddedFiles` | core done |
| Copy from a host that takes a fee: name the fee, offer "Leave out the fee" | `hostFees.ts` | core done |
| Change the folder: copy the files, write each feed, remove the old copies | `moves.ts` `planHostChange` (`folder`) | core done |
| Change the public address: write each feed again, a pointer file per earlier address | `moves.ts` (`address`), `feedOutput.ts` `buildPointerFeedXml` | core done |
| "Upload it yourself" host, `.zip` of the files | `zip.ts` | core done |

## MSP's own calls where Studio's notes are silent

- **The pointer file** is the whole feed at its new address, plus
  `<itunes:new-feed-url>` and the old address as its `atom:link rel="self"`. It keeps
  the feed GUID and every track GUID, so an app that ignores the tag still plays the
  release. The release notes do not say what Studio's pointer holds.
- **A move keeps the feed and track GUIDs.** Studio's Wavlake guide made a copy with
  new GUIDs; for a host change the notes say nothing. MSP keeps them (the podcast:guid
  spec: a GUID follows the podcast across hosts).
- **A folder change writes the pointer at the old feed address itself** (same host,
  MSP can write there) and keeps that file; it removes only the old songs and art. An
  address change writes no pointer: MSP gives them to the artist, because the old
  address may reach the same bucket, where a pointer would replace the new feed.
- **Fee rows MSP knows:** `wavlake@wavlake.com` (or a row named "Wavlake"),
  `boostbot@fountain.fm`, the two Epoch Radio rows, and any row with `fee="true"`. The
  Wavlake row "<artist> via Wavlake" at 100 % to Wavlake's node is the artist's own
  payment route, not a fee, and is never touched. The fee stays until the artist presses
  "Leave out the fee". A block whose only row is the fee keeps it.

## Not built yet

Filled in as the branch grows.
