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

Almost everything is in new files, so a merge of `master` rarely conflicts:

- `src/utils/studio/` — pure logic with tests: `layout.ts` (folders, short names,
  layout detection), `addTracks.ts` (which dropped file is which track), `hostFees.ts`
  (the fee row), `fileHosts.ts` (hosts and placements in localStorage), `feedOutput.ts`
  (the written feed, the pointer file, the address rewrite), `moves.ts` (a folder or
  address change as a plan), `addressCheck.ts` (Test the Links), `s3Store.ts`
  (S3 writes, reads, copies, removes; the CORS rule), `zip.ts` (a store-only zip
  writer, no dependency).
- `src/components/Studio/` — `FileHostsModal.tsx` (the File hosts window: list, add,
  key, settings, review and run a move), `StudioHostSection.tsx` (the editor's File
  host section), `HostFeeNotice.tsx`, `runMove.ts`, `studioStore.ts` (one small
  external store: hosts, placements, S3 keys in memory), `addressNetwork.ts`,
  `Studio.css`.
- Taken byte-identical from PR #214 (`feat/r2-bucket-upload`, held), with their tests:
  `src/utils/s3Sign.ts`, `bucketHost.ts`, `bucketProviders.ts`,
  `docs/hosting/s3-compatible-hosts.md`. Not changed here; #214 itself is untouched.
- Edits to existing files, kept small: `src/App.tsx` (the menu item "🗂️ File Hosts"
  and `<FileHostsRoot />`), `src/components/Editor/Editor.tsx` (`HostFeeNotice` at
  the top, `StudioHostSection` before Tracks), `src/components/BetaBanner.tsx` (two
  entries), `CLAUDE.md` (one line naming this file).
- Everything is behind **Show Beta Features** (☰ menu). The File host section is for
  album feeds only.

## How to try it

1. Turn on ☰ → Show Beta Features. Then ☰ → 🗂️ File Hosts → Add a File Host.
2. "Manual upload": a public address such as `https://example.com/music/`.
   "S3 or R2 storage": the S3 API address, the public address, then Unlock with Key
   (kept in this tab only). Put the CORS rule the form shows on the bucket first.
3. Open or import an album. The File Host section (above Tracks) shows the feed
   address. Add Tracks… (or Copy N Files Here for a release copied from another host),
   then Write to the bucket, or Make the .zip and upload its folders.
4. Test the Links. Then Podping as usual.
5. ☰ → File Hosts → Settings: change the folder or the public address. Review, then
   Make the Change.

## Tests

- Unit: `src/utils/studio/*.test.ts` (layout, Add tracks, fee rows on a real Wavlake
  corpus feed, the written feed and the pointer, the address rewrite, the move plans,
  the zip, the address check, the S3 client against a fake bucket).
- Browser: `tools/e2e-studio.mjs` (its header has the steps). 33 checks, last run
  2026-12-17 on the Mac mini: dev server, a local versitygw S3 server (throwaway keys,
  Colima, image from the NAS), a local web folder for the hand host, every `/api`
  request answered by the script, Chrome headless and muted, desktop width 1280.
- Not tested: a real R2 bucket or other real host, a host with no CORS headers in the
  browser (the "loads" fallback is unit-tested only), an S3 address change (the hand
  host's address change is tested), Safari and Firefox, the phone layout (Chad tests
  MSP at desktop width), the Desktop App (nothing is ported).

## What works like Studio

| Studio rc.41 | MSP on this branch | Status |
|---|---|---|
| A new host starts with a folder per artist, then per release; feed at `sara-jade/my-album/my-album.xml` | Add a File Host: layout "By artist, then release" (default) or "By release only" | built, browser-tested |
| Short names on Add tracks: `01-first-song.mp3`, `cover.jpg` | File Host section: Add Tracks… (pick or drop); songs in name order, new tracks for extra songs, the cover by name, junk skipped | built, browser-tested |
| A file on the host already keeps its name; a feed on a host keeps its address | `planAddedFiles` keeps a placed name; folders are fixed once a release is placed | built, unit-tested |
| A replaced file stays in the folder of the file it replaces | `replacedFilePath` | built, unit-tested |
| File hosts page: each host with its files and its folder layout; finds the layout of the files on the host | File Hosts window: each host, its releases and files, its layout, and "The files on the host agree" or the layout it found (from the feeds MSP placed) | built, browser-tested |
| A host type for a folder the artist uploads by hand (Bandzoogle, Squarespace); a .zip; a check of the upload and of each public address | Host kind "Manual upload", Make the .zip, Test the Links (feed guid and date, file size, or "loads") | built, browser-tested |
| S3 / R2 file host | Host kind "S3 or R2 storage", presets from #214, key in memory, connection check (write, public read, remove) | built, browser-tested on a local S3 server |
| Change the folder: copy the files, then remove the old copies | Settings → folder → Review → Make the Change; S3: copy, new feed, pointer at the old feed address, remove old songs and art; hand host: a .zip and a list of moves | built, browser-tested (S3) |
| Change the public address: write each feed again, a pointer file per earlier address | Settings → public address → Review → Make the Change; a .zip with `new-address/` feeds and `old-address/` pointer files | built, browser-tested (hand host) |
| A copy from a host that takes a fee: Review names the fee and offers to leave it out | Host fee notice at the top of the editor: "Wavlake fee, 5–10 %", Remove the Fee / Keep the Fee | built, browser-tested |
| Copy from another host downloads the audio and cover (Sara Jade guide) | Copy N Files Here: reads the songs and art at their old addresses, when that host sends CORS headers; else it says to download them and use Add Tracks | built, browser-tested (CORS host) |
| A mark when the hosted feed was changed outside the app: compares the dates, tells which file is newer; the artist keeps their copy or takes the hosted one | Before a write, MSP reads the hosted feed; when it is not the file MSP wrote last: "Edited elsewhere", which version is newer, Write MSP's Version / Load the Host's Version | built, browser-tested |

## MSP's own calls where Studio's notes are silent

- **Every label and message is MSP's own wording.** The left column of the table above
  describes Studio's behaviour; it does not quote Studio's labels. Studio's release notes
  use other button names for the same actions. When you update to a new MSI release,
  name the new behaviour in your own words too (MSI is AGPL-3.0, MSP is MIT).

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
  "Remove the Fee". A block whose only row is the fee keeps it.
- **The layout found on the host** comes from the feeds MSP placed there, not from a
  bucket listing: the #214 signer signs no query string, so there is no ListObjects.
- **S3 media writes always replace** (a short name can be replaced) and are cached
  5 minutes; feeds 60 seconds. #214's content-coded names were immutable for a year.
- **The bucket CORS rule adds DELETE** to #214's rule, for the folder change.
- **The key is never stored**, not even sealed: as in Studio, the artist gives it again each session (Unlock with Key).
- **Podping is not automatic** after a write: the artist uses the Podping button, as
  for every other MSP save path. No new podping trigger was added.
- **"Edited elsewhere" compares the exact text** with the copy MSP wrote last from this
  browser; the dates only say which one is newer. On another computer, the first write
  to a placed address always asks.

## Not built yet

- **Inbox, "Waiting for the other side", "Ask to Confirm…"** (rc.41): link claims
  between feeds. Large; MSP has publisher link-back checks but no index of claims.
- **People "Link It"** (rc.41): waits for the person feed design (#216, held).
- **Recovery key, passphrase, vault** (rc.41): MSP keeps no key at rest on this branch.
- **SFTP, a folder on this computer, "Show in Folder"**: desktop-app features; MSP web
  can not do them.
- **A change of the layout through Review** (rc.41): here the layout only applies to new
  releases.
- **Old files kept 7/30/90 days after a move** (rc.37 notes): here the old songs and art
  go at once (rc.41's folder change).
- **Hidden feed with no podping wait**: MSP pings hidden feeds on purpose.
- **Publisher (artist page) feeds on a file host**: the section is for albums only.
- **Moving a release between two hosts**, and moving a feed from MSP hosting
  (`/api/hosted`): not built.
- **The Desktop App**: nothing is ported.
