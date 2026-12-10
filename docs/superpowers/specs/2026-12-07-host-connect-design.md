# Host connect: put a feed and its files on the artist's own host — design

Date: 2026-12-07. Status: plan only. No feature code is written, nothing is bought, and no provider account is used. The PR that holds this file is a draft with the label `hold`; building starts only after Chad approves this design (then `superpowers:writing-plans`, run inline with `superpowers:executing-plans`).

**Parked by Chad on 2026-12-08** ("save this MSP hosting plan for a later date so I can come back to it"). Nothing in it is approved yet.

## Where this stopped (2026-12-08)

- **Decided by Chad:** stage 1 is the base URL and the zip; MSP-hosted feeds stay out of stage 1; when the songs and art are on nostr.build, the feed lives on MSP hosting (see "Decisions Chad made").
- **Open for Chad:** approve or correct this design; the MSP hosting questions in "MSP hosting beside user hosts" (items 1 to 5); where a nostr.build stage goes in the order (item 6 there).
- **My calls to check while reading:** the "My website" panel shape; the hash in each media file name; the feed URL freezing when MSP first sees it live; bucket before SFTP, R2 first, no Wasabi; bucket keys in the browser behind a passphrase; Desktop passwords in the OS key store.
- **Next step after a yes:** `superpowers:writing-plans` for stage 1 only, run inline.

## Intent

Today an artist who wants their feed on their own site downloads the XML from MSP, uploads it by hand, and types every media URL into MSP by hand before that. MSP's own hosting (`/api/hosted/{id}.xml`) is the only place MSP can put a feed for them, and it holds only the XML, never the audio or the art.

The direction (2026-12-07): MSP learns the artist's own host.

- **Every host:** a base URL setting (for example `https://example.com/feeds/`), so MSP writes the final media and feed URLs before anything is uploaded, plus a zip of the folder layout that the artist uploads as it is. Site builders that cannot host files (Bandzoogle-style) stay copy and paste.
- **Web app:** S3-type storage (Cloudflare R2, DigitalOcean Spaces, Backblaze B2, AWS S3). The browser uploads straight to the bucket and signs each request itself; the keys stay in the browser and never reach MSP's server. The artist sets CORS on the bucket once, and MSP shows the steps per provider.
- **Desktop App:** SFTP and cPanel-style hosts (DreamHost and similar), as Music Index Studio (MSI) does. No web relay that holds passwords.

Webhooks and Git-host OAuth were looked at and rejected for now.

Why: the artist owns the address that Podcast Index and listeners' apps keep, and MSP stops being a place the feed must live. This also serves the rule that Nostr and Bitcoin stay optional: the whole path (make → zip → upload → Podcast Index and podping) needs no account of any kind.

## Decisions Chad made (2026-12-07 and 2026-12-08)

1. **Stage 1 is the base URL and the zip.** The bucket upload and the Desktop SFTP upload are later stages; putting the bucket (stage 2) before SFTP (stage 3) is my call.
2. **Feeds that MSP already hosts are left out** of stage 1 and of the move design. How MSP hosting sits beside a user host is an open question for Chad (see "MSP hosting beside user hosts").
3. **Songs and art on nostr.build means the feed is on MSP** (2026-12-08): "For items that are hosted on Nostr.build, the feed has to be on MSP because the feed can't be hosted on Nostr.build." So a nostr.build path pairs a Blossom upload of the media with MSP's existing hosting (`api/hosted/`) for the XML, not with the Blossom feed pointer. When this path is built, and in which stage, is not decided.

Everything else below is a call made in this design, marked "my call" where it is not obvious from the brief. Chad can overrule any of them in review.

## Goals

- An artist with an ordinary web host (shared hosting, a static site, a bucket behind a domain) can go from MSP to a live, indexed feed without typing a single media URL.
- Every URL MSP writes for that feed comes from one base URL, and the feed URL never changes after the first export.
- MSP checks what the artist uploaded before it tells Podcast Index and podping, so neither fetches a missing or old feed.
- Bucket keys (stage 2) and SFTP passwords (stage 3) never pass through MSP's server, logs, Nostr sync or backups.
- The design reuses MSP's existing guards (URL rules, reachability check, Listing, `medium` on every podping) instead of adding a parallel path.

## Non-goals

- Moving a feed that already has an address (MSP-hosted, Wavlake, another host). That is the move tour's job (draft #206) and Chad's open question.
- Pulling media bytes from another host into the zip or the bucket. The browser cannot read them without CORS, and MSP never adds a CORS proxy. A link to media hosted elsewhere stays a link.
- Transcoding (MSI makes an MP3 from WAV or FLAC; MSP does not).
- Deleting files on the artist's host.
- Chapters files: MSP has no chapters field. A `podcast:chapters` element that came in with an import is passed through unchanged.
- Publisher catalog feeds in the folder layout (later; see "Staged order").
- Webhooks, Git-host OAuth, plain FTP, a relay that holds credentials.

## Anti-goals (a failure even if it "works")

- A key, a secret or a password reaching MSP's server, a log line, a Nostr event, a hosted feed's `.meta.json`, or a backup file.
- A feed URL that changes after it was published: Podcast Index and apps keep it for years (compare `msp.podtards.com`).
- An export or an upload that replaces a *different* album's feed at the same address.
- Podcast Index or a podping told about a feed that the host does not serve yet.
- A listener served old audio after the artist replaced a file.
- An import → re-save that loses or doubles an element (the round-trip hot spot).

## Current state

- **Save destinations** (`src/components/modals/SaveModal.tsx`, `SAVE_DESTINATIONS`): Local Storage, Download XML, Copy to clipboard, Host on MSP, Submit to PodcastIndex, Publish to Nostr Music, and three experimental ones (Nostr, Blossom, nsite). `SaveModal.tsx` is a deep fork in the Desktop App.
- **Submit to PodcastIndex** already has the five pieces the project rules ask of a manual feed-URL input (normalize, `getFeedUrlError` gate, `verifyFeedUrl` pre-flight with "Submit anyway", `force` and `isGuardRefusal`, normalize at the send site), and passes the feed's `guid` and `medium` to `/api/pubnotify`. Its URL field auto-fills from `hostedUrl ?? stableUrl ?? nsiteUrl`.
- **`/api/pubnotify`** (GET) runs `getFeedUrlError`, a rate limit, the reachability guard (`guardFeedSubmission`), the PI hub notify, `schedulePodping(url, { medium })` and `add/byfeedurl`. It works for any public feed URL, not only MSP's.
- **`/api/proxy-feed`** returns the bytes of a public, feed-shaped URL (4 MiB cap, every redirect hop checked by `safeFetch`, forced content type, `Cache-Control: public, max-age=60`). `/api/verify-feed-url` returns a verdict and never bytes.
- **Media fields are URLs only:** `Album.imageUrl`, `bannerArtUrl`, `podcastImages[].href`; `Track.enclosureUrl` (+ `enclosureLength`, `enclosureType`, `duration`), `trackArtUrl` (+ width, height), `bannerArtUrl`, `podcastImages[].href`, `transcriptUrl` (+ `transcriptType`), `alternateEnclosures[].sources[].uri`. MSP web has no file input for media.
- **The link check** (`linkCheck.ts` + `mediaProbe.ts`) loads media through `<audio>`, `<video>` and `<img>` elements, so it needs no CORS on the media host, but it learns only "loads", duration and image size, never the bytes.
- **Self link:** only publisher feeds get `<atom:link rel="self">`, from `sourceUrl`, and only when the passthrough has none (`hasSelfLinkPassthrough` in `xmlGenerator.ts`). Album and video feeds write none; an imported feed's own self link round-trips through `unknownChannelElements`.
- **No CSP** is set on the app pages. `@noble/hashes` is already a direct dependency.
- **Desktop App** (`ChadFarrow/MSP-2.0-Desktop-App`, read at `1033ff6`): Tauri 2 with `@tauri-apps/plugin-dialog` and `plugin-fs` (used by `src/utils/backup.ts` to save files), a Rust key store in `src-tauri/src/main.rs` (Argon2id + XChaCha20, mode `password` or `device`; `device` derives its key from the machine id), and no SFTP. It edits tracks in its own `TracksSection.tsx`.

## Approaches considered

### Order of the stages

| | Order | Trade-off | Verdict |
|---|---|---|---|
| A | Base URL + zip, then bucket, then Desktop SFTP | Stage 1 needs no keys, no CORS and no provider; it works on every host and builds the pieces (file intake, naming, URL rules, the check) that stages 2 and 3 reuse | **Stage 1 chosen by Chad; bucket before SFTP is my call** |
| B | Bucket first | One-click for bucket users, but every artist must set keys and CORS before anything works, and the file intake has to be built anyway | Later stage |
| C | Desktop SFTP first | One-click for shared hosts, desktop only; the web app gets nothing | Later stage |

### Shape of stage 1 (my call; sent to Chad 2026-12-07, not yet confirmed by him)

| | Shape | Trade-off | Verdict |
|---|---|---|---|
| 1 | One "My website" panel: base URL once, drop the album's files, MSP matches them to tracks and fills every URL field | Mostly new files, so the Desktop App gets it with a few named hand edits; the editor's URL fields stay the single source of truth | **Chosen** |
| 2 | A "Pick file" button beside each URL field | More direct, but about eight fields in `Editor.tsx` and the fork's own `TracksSection.tsx` change, each needing a hand port | Rejected |
| 3 | Feed only: MSP composes URLs from names the artist types; the zip holds only the XML | Least work, but one typo is a broken link that nothing catches before upload | Rejected |

## Design

### The site record (where the base URL lives)

A new module `src/utils/siteHost.ts` (name is the builder's call) keeps two records in `localStorage`, outside the feed state:

```ts
interface SiteHost {
  id: string;            // random
  label: string;         // "My website"
  baseUrl: string;       // https://example.com/feeds/  (always ends with "/")
  kind: 'manual' | 's3'; // 'sftp' exists only in the Desktop App
  s3?: S3Target;         // stage 2: endpoint, bucket, region, key prefix; never the keys
}
interface FeedPlacement {
  podcastGuid: string;
  hostId: string;
  baseUrl: string;       // copied from the SiteHost when the placement goes live
  slug: string;
  state: 'draft' | 'live';
  lastExport?: { at: string; feedSha256: string; files: string[] };
}
```

**When the feed address freezes (my call).** A placement starts as `draft`. It becomes `live` the first time "Check my website" sees the exported feed at its address, or at the first Podcast Index send, whichever comes first; the base URL is then copied into the placement.

- While `draft`, the artist can change the base URL or the slug (a typo, a folder outside the site's document root). The panel then rewrites every URL it wrote for this feed (the ones under the old `<base><slug>/`), and the next zip carries the new layout. A zip downloaded with the old address is simply not used.
- Once `live`, the address is the feed URL in apps and in Podcast Index, so a change is a move and stage 1 refuses it (moves are out of scope).
- Editing the base URL of a shared `SiteHost` changes only the `draft` placements that use it. A `live` placement keeps its own copy, so one edit never moves an album that is already published.
- "Forget this placement" (with a warning when it is `live`) removes the record from this browser and changes no field of the feed, for an artist who wants to start over.

Why outside `Album` (my call): a new `Album` field needs a `FeedAction` and reducer change in `feedStore.tsx`, a deep fork, and would ride along into Nostr sync, backups and hosted saves. The placement is a fact about this artist's site, not part of the feed. The durable copy is the feed's own self link: when a feed is imported from its site URL, the panel reads the passthrough `atom:link rel="self"` and offers that folder as the base URL, so another browser recovers the placement.

Base URL rules:

- `https://` only. `http://127.0.0.1` and `http://localhost` are accepted in a development build only, for the tests.
- No query or fragment; a missing trailing `/` is added. The host goes through `new URL()` (an IDN becomes punycode).
- The composed feed URL (`baseUrl + slug + '.xml'`) must pass `getFeedUrlError`, or the panel says why.
- A `*.r2.dev` base URL is refused (my call): Cloudflare documents `r2.dev` as rate-limited and for development only, and a feed URL must last for years. The panel points the artist at a custom domain.

### Every URL MSP writes, and which ones the base URL drives

| URL | Written as | Driven by the base URL? |
|---|---|---|
| Feed address | `<base><slug>.xml` | Yes: the self link, the PI submit URL, the podping URL |
| Audio or video (`enclosureUrl`) | `<base><slug>/<file>` | Yes, when its file came through the panel |
| Album cover (`imageUrl`), album banner (`bannerArtUrl`) | `<base><slug>/<file>` | Same |
| Track art, track banner | `<base><slug>/<file>` | Same |
| Transcript (`transcriptUrl`) | `<base><slug>/<file>` | Same |
| Extra images (`podcastImages[].href`), alternate versions (`alternateEnclosures[].sources[].uri`) | `<base><slug>/<file>` | Same; offered in the match table when the builder adds them (see "Left to the builder") |
| Website `<link>`, funding links, person `href`/`img`, value recipients | unchanged | No |
| A media URL on another host | unchanged | No: MSP cannot fetch those bytes |
| `podcast:publisher` / `remoteItem` feed URLs, a passed-through `podcast:chapters` | unchanged | No (publisher feeds join in a later stage) |

The panel writes these values into the existing fields with the existing actions (`UPDATE_ALBUM`, `UPDATE_TRACK`). The match is computed after an `await` (hashing), so the dispatch looks up each track's index by `Track.id` at dispatch time, never by an index captured before the `await`. A track that already has an `enclosureUrl` on another host asks before its link is replaced. A new audio file never changes a track's `guid` (only a press does).

Changing the base URL or the slug of a `live` placement is a move, and stage 1 refuses it with a short explanation (moves are out of scope). A `draft` placement can change both (see "When the feed address freezes").

### Folder layout and file names (my call)

```
<base>/
  my-album.xml
  my-album/
    cover.7c41e0b2.jpg
    cafe-song-final-master.4be2a91c.mp3
    cafe-song-final-master.d03f8a6e.vtt
```

- **Feed slug:** made from the album title, editable while the placement is `draft`, fixed once it is `live` (it is the feed URL). Several albums share one base URL, each with its own `<slug>.xml` and `<slug>/`. This is the layout MSI uses too, so an artist who uses both tools gets the same tree.
- **File names:** the artist's own file name made safe, plus a content code, plus the extension:
  - Unicode NFKD, combining marks removed, lower case, every run of characters outside `a-z0-9` becomes one `-`, no leading or trailing `-`, at most 60 characters. A name that ends up empty (for example all non-Latin script) becomes `track-<n>`, `cover` or `file-<n>`.
  - The content code is the first 8 hex characters of the file's SHA-256, computed by streaming `file.stream()` through `@noble/hashes` (already a dependency), so a large file never sits in memory whole.
  - The extension is the original one in lower case (`.jpeg` stays `.jpeg`). The MIME type comes from the extension, not from `file.type`, which browsers often leave empty.
  - Example: `Café Song (Final Master).MP3` → `cafe-song-final-master.4be2a91c.mp3`.
- **Why a code on every file, not only on a clash:** MSP web keeps no list of what is on the host, so it cannot see a clash. With the code, a replaced master always gets a new name (no cache serves old audio), an unchanged file keeps its name on every export (re-uploading it is harmless), and accents, spaces and letter case never reach the URL, so the name survives any unzip tool and any case-sensitive host.

### Overwrite and cache rules (every host)

- **Media names never repeat with new bytes** (the content code). They can be cached for a year: in stage 2 MSP sets `Cache-Control: public, max-age=31536000, immutable` on media.
- **The feed keeps one stable address** and is the only file that is ever replaced. In stage 2 MSP sets `Cache-Control: public, max-age=60` on it (my call; same order as MSP's own hosted feeds). For a hand upload MSP cannot set headers; the help text says that most shared hosts serve a static file with `Last-Modified` and no long cache, and that a CDN in front of the site must not cache `.xml` for long. Cloudflare does not cache `.xml` by default (docs, 2026-12-07).
- **Upload order, every host:** media first, feed last. A podcast app never reads a feed that names a file that is not there yet.
- **Before the first export to a new slug**, MSP fetches `<base><slug>.xml` through `/api/proxy-feed`:
  - a feed with a different `podcast:guid` → MSP refuses the slug and proposes `<slug>-2`;
  - a feed with this feed's guid → the export goes on (a re-export from another browser);
  - 404 → the slug is free (this cannot tell a free slug from a wrong folder; the `draft` state covers that case);
  - 415 (the address answers, but not with a feed; many hosts answer a missing file with a web page) → treated as 404, the slug is free;
  - 403, a timeout or a 5xx → MSP says it could not check, and the export goes on.
- Old files are not deleted. The export dialog lists the files the last export from this browser used and the feed no longer uses, so the artist can delete them by hand if they want.

### Stage 1: the "My website" panel and the zip

**Where:** a new collapsible section (`Section.tsx`) in the album and video editors, behind `showBeta` with `<BetaTag />`, the `beta-field` class and a `BETA_FEATURES` entry (my call: it is an editor feature users may try). Publisher mode does not show it yet.

**Steps the artist sees:**

1. Type the base URL once (it is remembered for the next album) and confirm the feed name (`my-album`). The panel shows the final feed address.
2. Drop the album's files on the panel (or pick them, or pick a folder). Accepted: audio and video types MSP already knows, images, and transcript types from `TRANSCRIPT_TYPES`.
3. MSP hashes each file (with progress), reads each audio or video duration through a local `<audio>`/`<video>` element on an object URL (no network), reads each image's size, and proposes a match:
   - audio: a leading track number in the file name (`01`, `1 -`, `track 01`), then the normalized title, then the order;
   - an image named `cover`, `folder`, `front` or `artwork` → the album cover; an image whose name matches a track → that track's art;
   - a transcript whose name matches a track → that track's transcript.
   Each row has a select to change the match. Unmatched files are listed. More audio files than tracks: the panel offers to add tracks, titled from the file names.
4. "Use these files" writes the URLs, `enclosureLength` (the file size), `enclosureType`, `duration`, art width and height, and `transcriptType` into the feed.
5. Save → a new destination **"Zip for my website"**: the dialog lists what the zip holds and what must already be on the site, then downloads `my-album.zip`.
6. The artist extracts the zip into the folder the base URL points to, and uploads its contents (not the `.zip` file).
7. **"Check my website"** (below), then **"Send to Podcast Index"**.

**The zip:**

- Store-only (no compression: audio and images are compressed already), ZIP64 when it passes 4 GiB or 65,535 entries. A small streaming writer such as `client-zip` (MIT) or MSP's own; the builder picks. A new dependency is added to the Desktop App first (its `package.json` and lockfile are diverged).
- It holds `my-album.xml` and `my-album/` with every file MSP holds in this tab, and nothing else (no read-me file: it would become public on the site).
- The XML is generated with `lastBuildDate` set to now (the hot spot "a save path that does not refresh lastBuildDate"), by a function in the new module that sets it itself, so a unit test can pin it.
- Delivery: where the browser has `showSaveFilePicker` (Chrome, Edge), the zip streams to disk with no size limit. Elsewhere (Firefox, Safari) it is built as a `Blob` and downloaded; above 2 GiB the dialog offers "feed and art only" and the artist uploads the audio by hand (my call; the builder measures the real limit in Safari and Firefox).

**Files live only in the tab.** MSP keeps the dropped `File` objects in memory, keyed by their final URL; nothing is written to IndexedDB (my call: an album of WAV files is too large for browser storage). After a reload, the URLs stay in the feed and the files are gone. So the second and later exports work like this:

- The zip holds the feed and the files dropped in this tab.
- The dialog lists every URL under the base URL whose file MSP does not hold now, under "must already be on your website".
- "Feed only" is one click, for an edit that changed no file.
- Because names carry content codes, an unchanged file keeps its name, and a dropped file that was already uploaded is simply the same file again.

**Self link (the round-trip hot spot).** `generateRssFeed(album, options?)` gets an optional `{ selfUrl }`. Only the zip export (and stages 2 and 3) pass it.

- With `selfUrl`: the channel gets one `<atom:link href="…" rel="self" type="application/rss+xml" />`, the `atom` prefix is declared before the namespace declarations are built, and any `rel="self"` entry is left out of the passthrough copy for this one generation. Other `atom:link` rels (`hub`, `next`, …) are kept.
- Without it: the output is byte-identical to today. The self link stays a passthrough element in the model, so the "modelled or passed through, never both" rule holds.
- Pins in `xmlGenerator.test.ts`: no `selfUrl` → unchanged output; `selfUrl` with no passthrough → one self link; `selfUrl` with a passed-through self link to an old URL and a `hub` link → one self link with the new URL and the `hub` link kept; parse that output and generate again with `selfUrl` → still one. The corpus snapshot (`feedCorpus.roundTrip.test.ts`) must not change.

**"Check my website"** (after the hand upload):

1. **The feed.** MSP fetches `/api/proxy-feed?url=<feed URL>?msp-check=<random>` with `cache: 'no-store'` and compares the body with the XML of the last export (its SHA-256 is kept in `lastExport.feedSha256`). The compare ignores `\r` characters, because an FTP client in ASCII mode can change line endings and `/api/proxy-feed` hands the body over as decoded text; podcast apps read both the same. The random query keeps MSP's proxy, the browser and an ordinary CDN from answering with an older copy; a static host ignores it. If the host refuses the query, MSP tries the plain URL and says the result may be cached.
   - Same bytes: "Your website serves the new feed."
   - Other bytes: "Your website serves an older or different feed. Upload `my-album.xml` again."
   - 404, or a page that is not a feed (415): "No feed at <address>. Check that you uploaded the contents of the zip into <folder>." `/api/proxy-feed` passes the host's 404, 403 and 5xx status through, so each gets its own sentence.
   This proves the bytes at the origin. It does not prove what every cache in front of the site serves; the text says so when the plain URL and the check URL differ.
2. **The media.** The existing link check runs over every audio, video and image URL under the base URL. It proves each file loads in a browser and that each duration matches the one MSP read from the file. Transcripts and banners are outside the link check; for those the builder uses the `reachable` answer of `/api/verify-feed-url` (its `looksLikeFeed` is ignored for them) or a lighter equivalent. It cannot prove the bytes: the artist's host sends no CORS headers, and `/api/proxy-feed` serves feeds only. The panel states this limit in one line.
3. **Podcast Index.** "Send to Podcast Index" opens the existing Submit to PodcastIndex destination with the feed URL filled in (the auto-fill gets the site URL as a fourth source). No new submit path is written, so the five pieces, `guid` and `medium` come with it.
   - A feed whose Listing is hidden (`itunes:block` / `podcast:block`) gets no button; the panel says why, as the nsite path does.
   - Before the button, MSP looks the feed's GUID up in Podcast Index (read-only `/api/pisearch` by GUID). If PI already lists it at another address, the panel warns that sending the new address makes a second entry and that moving a feed is not part of this version. It is a warning, not a block (my call).

**Feeds this stage leaves alone (my call, from Chad's decision 2):**

- A feed MSP hosts: the panel shows "This feed is hosted on MSP. Putting it on your own website is not part of this version." and offers no export. MSP knows a feed is hosted when this browser holds its credentials (`getHostedFeedInfo(podcastGuid)`), or when a GET of `buildHostedUrl(podcastGuid)` answers 200 (a read-only call; the feed id is the public GUID).
- A feed whose passed-through self link names a different address than the panel would write: the panel says the feed already lives at that address, that a new address is a move, and that apps and Podcast Index keep the old one. Export needs an "I understand" tick.

**Desktop App, stage 1.** New files sync as they are. Named hand edits on the fork:

- `src/components/Editor/Editor.tsx` (fork copy): mount the panel section.
- `src/components/modals/SaveModal.tsx` (fork copy): the "Zip for my website" destination and the PI auto-fill source.
- The zip is saved with `plugin-dialog`'s `save()` and `plugin-fs`'s binary write, as `backup.ts` saves a backup; the builder checks that a path chosen in the dialog is inside the fs scope.
- The fork's `TracksSection.tsx` needs no change: the panel writes the existing track fields.
- The new shared modules must not call `fetch('/api/…')` themselves: the fork rewrites such calls to `apiFetch()` and would then own its own copy of each file. They take the fetch function as a parameter, passed in from `Editor.tsx` and `SaveModal.tsx`, the files that get hand edits anyway.
- `SaveModal` is mounted from `App.tsx`, also a deep fork. If the new destination needs a new prop, that is a third hand edit; the builder avoids it if possible.

### Stage 2: upload to a bucket from the browser (web)

**Providers.** R2 first (free egress, documented conditional writes, documented use of `aws4fetch`), then AWS S3, Backblaze B2 and DigitalOcean Spaces. **Wasabi is not offered** (my call): its own docs say not to put keys in browser-side JavaScript, trial accounts cannot make files public, and its egress policy can limit or suspend an account whose monthly downloads pass its stored volume, which is what public podcast audio does.

**Two addresses per host.** The S3 target (endpoint, bucket, region, optional key prefix) is where MSP writes; the public base URL is where apps read. They are separate fields. "Test the connection" proves they meet:

1. PUT `<prefix>.msp-check.xml` (a tiny valid RSS document with a random title) with `If-None-Match: *` where the provider supports it.
2. Fetch `<base>.msp-check.xml` through `/api/proxy-feed`; the same random title proves that the public URL serves that bucket and prefix.
3. A second PUT with `If-None-Match: *` answering 412 proves conditional writes; the result is stored per host. The file stays (about 200 bytes) and is overwritten by the next test, so MSP needs no delete permission.

This is the probe idea of MSI's S3 connector. MSP differs in one point: a provider without a 412 is not refused (see the feed write below).

**Signing.** SigV4 in the browser with WebCrypto, `UNSIGNED-PAYLOAD` so a large file is not hashed for the signature. `aws4fetch` 1.0.20 (MIT, no dependencies) does this; Spaces needs `service: 's3'` and `region` passed explicitly. My call: `aws4fetch` (R2 documents it, and it is small). An own signer could keep the secret as a non-extractable `CryptoKey` (`HMAC` key of `"AWS4" + secret`), so a script in the page never reads the raw secret. That gains little: the holder of that key can still derive a signing key for any date, so while the keys are unlocked such a script can make signing keys for every day until the artist replaces the key. It is not worth a signer of MSP's own.

**Writes.**

- Media first. A content-coded name that already exists holds the same bytes: `If-None-Match: *` (R2, AWS) answers 412, or a `HEAD` shows the same `Content-Length` (B2, Spaces); both mean "already there", skip it.
- One `PUT` per file up to 2 GiB; multipart is a later step (my call: an album rarely needs it, and multipart needs `POST` in CORS and an abort path).
- `Content-Type` from the extension; the feed as `application/rss+xml; charset=utf-8`. `Cache-Control` as in "Overwrite and cache rules".
- `x-amz-acl: public-read` on Spaces only (a limited Spaces key cannot use bucket policies). Never on R2 (not implemented), B2 (must equal the bucket setting) or AWS (ACLs are off by default).
- The feed last, at its stable key:
  - R2 and AWS: `If-Match: <ETag of the feed MSP last wrote>` (or `If-None-Match: *` the first time). A 412 means another tool or browser changed the feed since; MSP stops and shows both versions' dates.
  - B2 and Spaces (no documented conditional write; B2 reportedly errors on `If-None-Match`): `HEAD` first and compare `Last-Modified` and `Content-Length` with the last write; both are CORS-safelisted, so no `ExposeHeaders` is needed. The gap between the `HEAD` and the `PUT` is accepted: the race is between two sessions of the same artist. MSI refuses such providers; MSP warns once in the host settings instead.
  - **No stored last write** (a second browser, or cleared storage), on any provider: the feed exists but this browser never wrote it. MSP reads the live feed through `/api/proxy-feed` and checks that its `podcast:guid` is this feed's. Then it offers "Replace the feed on your host" with the date it was last changed. On yes, R2 and AWS take a fresh `HEAD` and write with `If-Match: <that ETag>`; B2 and Spaces write after the `HEAD` compare. A different guid is a hard stop (another album owns that address). This keeps an overwrite by another tool, such as MSI, visible without locking the artist to one browser (my call).
- Then the same check as stage 1 (feed bytes through `/api/proxy-feed`, media through the link check), then "Announce the update" (below).

**Where the keys live and how they are protected.**

- Stored in IndexedDB as ciphertext, in a database of their own, never in the feed state, `localStorage` feed drafts, Nostr sync, the hosted `.meta.json` or a backup file.
- **Passphrase wrapper (the default, needs nothing else):** AES-256-GCM, with the key derived from the artist's passphrase by Argon2id (`@noble/hashes`) at settings the builder measures to about one second on a mid-range laptop, or PBKDF2-SHA-256 at 600,000 iterations if Argon2id is too slow in Safari. The artist types the passphrase once per session.
- **Nostr wrapper (optional, for artists already signed in with a signer):** the secret is encrypted to the artist's own pubkey with NIP-44 through the signer (`window.nostr.nip44` for NIP-07, `nip44_encrypt` for NIP-46), with `checkSignerConnection()` and the timeout wrappers. NIP-07 marks `nip44` optional, and encrypting to one's own key is not a documented pattern, so the builder tests Sidecar (NIP-07), Clave and Amber (NIP-46); a signer that refuses falls back to the passphrase.
- No recovery wrapper (my call): a lost passphrase costs only a new key from the provider.
- After unlock, the secret is held in memory only. The keys lock after 15 minutes without an upload (the memory copy is dropped), and "Forget these keys" deletes the stored copy.
- **Never sent to MSP:** every signed request goes from the browser to the bucket. A browser test records every request to MSP's own origin during a full upload and fails if the access key id or the secret appears in any URL, header or body.
- **Threat model, stated in the settings:** encryption at rest protects a stolen disk or a copied browser profile. It does not protect against a script running in MSP's page while the keys are unlocked: that script can read the secret and use it until the artist replaces the key at the provider. So MSP asks for the narrowest key the provider offers, never asks for delete permission, and the setup text says so per provider. A CSP for MSP's pages (there is none today) would shrink this risk; it is listed as a follow-up, not part of this work.

**Narrowest key per provider** (from docs, 2026-12-07, untested):

| Provider | Key MSP asks for | Note |
|---|---|---|
| R2 | API token, "Object Read & Write", scoped to the one bucket | It cannot set CORS; the artist sets CORS in the dashboard |
| AWS S3 | IAM user with `s3:PutObject` and `s3:GetObject` on `arn:aws:s3:::<bucket>/<prefix>*`, and `s3:ListBucket` on the bucket limited to the prefix | `GetObject` is needed for `If-Match`; without `ListBucket` a `HEAD` of a missing file gives 403, not 404 |
| Backblaze B2 | Application key restricted to the bucket, "Read and Write", optional file-name prefix | |
| Spaces | "Limited access" key, Read/Write/Delete on the one bucket | Spaces has no write-only level; it cannot set CORS |

**CORS steps per provider** (from docs, 2026-12-07, untested; each is tested on a real bucket before MSP calls it working):

All samples list the headers explicitly: `Access-Control-Allow-Headers: *` does not cover `Authorization`. They list every origin MSP runs on.

- **Cloudflare R2:** Dashboard → R2 object storage → the bucket → Settings → CORS Policy → Add CORS policy → JSON:
  ```json
  [{"AllowedOrigins":["https://musicsideproject.com","https://www.musicsideproject.com","https://new.musicsideproject.com"],
    "AllowedMethods":["GET","HEAD","PUT"],
    "AllowedHeaders":["authorization","x-amz-date","x-amz-content-sha256","content-type","cache-control","if-match","if-none-match"],
    "ExposeHeaders":["ETag"],"MaxAgeSeconds":3600}]
  ```
  Public access needs a custom domain in the same Cloudflare account (`r2.dev` is refused, see above). After a CORS change on a custom-domain bucket, purge the cache. A change can take up to 30 seconds.
- **AWS S3:** Console → the bucket → Permissions → Cross-origin resource sharing (CORS) → Edit → the same JSON. Public read: clear "Block all public access" on the bucket and add a bucket policy that grants `s3:GetObject` to everyone; an account-level block still wins. AWS recommends CloudFront in front.
- **Backblaze B2:** the CLI (no confirmed web form for these headers):
  `b2 bucket update --cors-rules '<json>' <bucket> allPublic` with
  ```json
  [{"corsRuleName":"mspBrowserUpload","allowedOrigins":["https://musicsideproject.com","https://www.musicsideproject.com","https://new.musicsideproject.com"],
    "allowedOperations":["s3_put","s3_get","s3_head"],
    "allowedHeaders":["authorization","x-amz-date","x-amz-content-sha256","content-type","cache-control"],
    "maxAgeSeconds":3600}]
  ```
  The last argument also sets the bucket type, so it must be the current one (`allPublic` for a public feed bucket). The first public bucket needs a verified email and a payment history. `s3_head` is not confirmed by the docs; the test settles it. Free egress through a partner CDN (Cloudflare and others) is the usual production path.
- **DigitalOcean Spaces:** Control panel → Spaces Object Storage → the bucket → Settings → CORS Configurations → Add: origin `https://musicsideproject.com` (one rule per origin), methods GET, PUT, HEAD, headers `authorization`, `x-amz-date`, `x-amz-content-sha256`, `content-type`, `cache-control`, `x-amz-acl`, max age 3600. No `ExposeHeaders` is needed for MSP's Spaces path. Files are private by default; MSP sends `x-amz-acl: public-read`. Use the origin URL for the feed: the Spaces CDN keeps files for an hour by default. Which signing region Spaces wants (`us-east-1` or the region slug) is documented both ways; the test settles it.

Each provider's steps appear in the host settings as a short numbered list with a copy button for the JSON, and a "Test the connection" button that turns a CORS failure into the sentence "The bucket refused the browser: check the CORS rule (step 2)".

**Desktop App and buckets.** The webview path needs the Tauri origins in CORS (`tauri://localhost`, and `http://tauri.localhost` on Windows). A Rust upload path needs no CORS at all. Neither is in stages 1–3; the later choice is in "Staged order".

### Stage 3: SFTP from the Desktop App

This stage lands in `ChadFarrow/MSP-2.0-Desktop-App`, not here. The host-neutral parts (the file plan, names, URLs, the check) are the shared modules from stages 1 and 2; the fork adds an SFTP uploader behind the same interface (`src/utils/hostUpload.ts` in web, implemented for buckets; the fork registers its SFTP one).

- **Library (my call):** `russh` 0.66 + `russh-sftp` 4.0 (async on tokio, which Tauri already runs; the SSH protocol in safe Rust). The crypto backend (`ring` or `aws-lc-rs`) is the one that builds on every target of the fork's release workflow. MSI uses the `ssh2` crate (bindings to the C library `libssh2`, which needs OpenSSL), which is harder to build for three platforms.
- **Auth:** password, or a private key file the artist picks (OpenSSH format, optional passphrase).
- **Where the password lives:** the operating system's credential store through the `keyring` crate (macOS Keychain, Windows Credential Manager, the Secret Service on Linux). Where there is none (some Linux desktops), the fork's existing key store in `password` mode. Never the `device` mode: its key comes from the machine id, which any local program can read. The password goes from the form to a Rust command once and is never returned to the webview; the webview only learns "stored: yes/no".
- **Host key check:** trust on first use. The first connection shows the key type and its SHA-256 fingerprint (`SHA256:…`, as `ssh` prints it) and waits for the artist to accept it; the help text says where cPanel and DreamHost show the fingerprint, if they do (the builder checks). A changed key stops the upload with the old and the new fingerprint. Only an explicit "Forget the old key", with a warning, clears it. `russh` rejects every key unless `check_server_key` is overridden, so the default is safe.
- **Two addresses again:** host, port, user and remote folder (for example `/home/<user>/example.com/feeds/`) for the write; the public base URL for the read. "Test the connection" writes `.msp-check.xml` to the remote folder and reads it back through the base URL, which catches the usual mistake of a remote folder outside the site's document root.
- **Writes:** `mkdir -p` the album folder; media first, skipped when a file of that name and size exists; each file goes to a temporary name (`.<name>.msp-tmp-<random>`) and is renamed into place, with the `posix-rename@openssh.com` extension when the server offers it. Without it the old feed is removed and the new one renamed, a short gap that the feed-last order keeps harmless for media (MSI requires the extension; MSP accepts the gap, my call). The feed goes last.
- **FTPS** (explicit TLS, `suppaftp` with rustls) follows SFTP, for cPanel plans that offer FTP but no SSH. Implicit FTPS and plain FTP are never offered.
- **Tests and release:** see "Tests". The fork's release workflow has no concurrency group, so its PRs merge one at a time.

### Podping and Podcast Index after an upload

- After a hand upload (stage 1), the artist presses "Send to Podcast Index" after the check; it is the existing destination, so it calls `/api/pubnotify` with `url`, `guid` and `medium`. That one call does the PI hub notify, `schedulePodping(url, { medium })` and `add/byfeedurl`. Later edits use the same button; the text calls it "Tell podcast apps about the update" once the feed is indexed.
- After an automatic upload (stages 2 and 3), one "Announce the update" checkbox (on by default, off and hidden for a feed with Listing hidden) runs the same call after the check passes. MSI has the same one-checkbox idea.
- MSP's `HOSTED_FEED_SETTLE_MS` wait applies to MSP's own URLs only. A user-host feed needs no fixed wait, because the check has already seen the new bytes at the origin.
- A failed check never sends anything; the artist can still use the destination's own "Submit anyway".

### MSP hosting beside user hosts (open: Chad decides)

Chad has not decided how MSP hosting should work next (2026-12-07), so this design makes no choice here. The questions, with the options seen so far:

1. **Which URL is canonical** when a feed exists both on MSP and on the artist's site? Podcast Index keys a listing by URL, so two URLs with one GUID give two entries. Options: one address per feed, always (MSP-hosted or self-hosted, never both); or MSP keeps a copy that is never sent to Podcast Index (a backup, not a second feed).
2. **What happens to an MSP-hosted feed that moves** to the artist's site? Options: MSP's copy gets `itunes:new-feed-url`, the hosted endpoint answers 301 to the new address, MSP podpings the old URL and tells Podcast Index; or moves stay manual and the move tour (#206) explains the steps. The first needs a change to `api/hosted/` and touches the known `.meta.json` read-modify-write risk.
3. **Podcast Index and podping after an upload to a user host** are covered above; for an MSP-hosted feed nothing changes.
4. Whether MSP hosting stays open to new feeds at all (MSP already avoids free anonymous hosting).
5. **Publisher feeds for self-hosted music** (Chad's goal, 2026-12-07: a reason he values a host MSP can write to). A publisher feed lists album feeds by `remoteItem`, and each album feed links back with `podcast:publisher`. On a user host MSP must write both: the publisher feed, and the link-back in every album feed it names. The zip of stage 1 cannot keep them in step (the artist uploads each change by hand); stage 2 and stage 3 can. How MSP-hosted and self-hosted albums mix in one publisher feed is part of this question.
6. **nostr.build, or another Blossom server, as a media host** (raised 2026-12-07). Decided 2026-12-08: the feed for such media lives on MSP hosting (decision 3). Still open: which stage builds it, and whether servers other than nostr.build are offered. Facts checked on 2026-12-07:
   - `blossom.nostr.build` answers a CORS preflight for `PUT /upload` from any origin with `Authorization` allowed, so the browser can upload songs and art signed by the artist's Nostr key (kind 24242), with no MSP proxy and no stored password. No real upload was made.
   - Its published NIP-96 info lists `image/*`, `video/*` and `audio/*`, with 20 MiB per file on the free plan. A typical MP3 fits; a WAV usually does not. Whether it accepts feed XML, chapters JSON or transcripts is not known (the upload-requirements check needs a signed request).
   - A Blossom URL is the file's SHA-256, so each feed edit gets a new URL. The only fixed feed address today is MSP's `/api/feed/<npub>/<guid>.xml`, which redirects to the newest kind 1063 event. That keeps MSP in the path (its domain, and the npub in the URL), and a lost key freezes that feed for good: no new copy, no `itunes:new-feed-url`. With only the media on nostr.build and the feed on the artist's site, a lost key stops new uploads and nothing else.
   - So it would be a media-only host kind whose file URLs come back from the upload; the base URL does not drive them. Nostr stays optional: it is one host choice beside the others, never the only path.
   - With the feed on MSP hosting, a lost Nostr key stops new uploads and deletes on nostr.build, and nothing else: the hosted feed keeps its own edit credential, so MSP can still change it (for example, to point at songs on another host).
   - Notes for the builder of that stage, not checked: Blossom auth is one signed event per upload, so an album of 12 songs and its art means about 13 signer prompts (check whether one kind 24242 event may carry several `x` tags); a file over the plan's size limit is refused before the upload starts; the URL MSP writes is the one in the server's blob descriptor, never one MSP composes; tests use a local Blossom server in the sandbox, never nostr.build.
   - MSP's Blossom save today (`uploadFeedToBlossom`, save mode `blossom`) is behind `showExperimental`, uploads the feed XML only, and defaults to `blossom.primal.net`.

### What MSI does the same way, and where MSP differs

Music Index Studio (`InTheMorning/musicindex-studio`, public, AGPL-3.0; read at commit `68a1176`, release rc.37). MSP takes ideas, not code.

| Topic | MSI | MSP in this design | Why MSP differs |
|---|---|---|---|
| Folder layout | `<release>.xml` + `<release>/` (ADR 0032) | Same | Same tree for artists who use both |
| Where connectors run | In Rust on MSI's server or desktop app, so no bucket CORS | In the browser for web; the artist sets CORS once | MSP web has no server-side connector, and keys must not reach MSP's server |
| S3 conditional writes | A probe; providers without a 412 are refused (ADR 0046) | Same probe; B2 and Spaces allowed with a `HEAD` compare and one warning | B2 and Spaces are common with musicians; the race is the artist against themselves |
| Multipart | 16 MiB parts above 64 MiB (ADR 0046) | One `PUT` up to 2 GiB first; multipart later | Fewer CORS methods and no abort path in the first version |
| SFTP | `ssh2`, trust-on-first-use SHA-256 fingerprint, needs `posix-rename` (ADR 0047) | `russh`, the same fingerprint flow, accepts a server without `posix-rename` | Easier cross-platform builds; many shared hosts are old |
| Replacing a file | A content code only when the name clashes (ADR 0040, ADR 0287) | A content code on every file | MSP web cannot see what is on the host |
| Hand upload | An "Upload by hand" host that checks every file by SHA-256 | Exact check for the feed; media checked by load and duration only | The artist's host sends no CORS headers, and MSP's proxy serves feeds only |
| Secrets | Vault with passphrase, NIP-44 self and recovery wrappers (ADR 0013); desktop keyring | Passphrase, optional NIP-44 self wrapper, no recovery; desktop OS keyring | A lost bucket key is cheap to replace |
| Feed GUID | UUIDv5 of the first URL; a manual host gets a random one | The GUID MSP already has, never derived from a URL | The GUID must survive a move; MSP's GUIDs exist before any URL |
| Moves | `itunes:new-feed-url`, old files kept 7/30/90 days, a podping of the move (ADR 0299, ADR 0184) | Not in these stages | Chad's decision 2; the move tour covers imports |
| Announce | One announcement choice at the write (ADR 0136) | One "Announce the update" checkbox; a button after a hand upload | Same idea |
| Transcoding | WAV/FLAC → MP3 + FLAC | None | Non-goal |

Where MSP must not fall behind: the folder layout, the fingerprint check, media-first and feed-last order, and not announcing before the host serves the feed. Where MSP should not copy blindly: refusing providers without conditional writes, and the URL-derived GUID.

## Tests

`npm test` stays hermetic (the review gate blocks the network on macOS). Rule 10 applies: each stage is driven in a real browser before its PR. MSP is tested at desktop width; a phone check is a quick look only.

**Stage 1**

- Unit (node): file-name rules (accents, NFC and NFD input give one name, spaces, case, empty results, 60-character cut, the extension map); the streamed SHA-256 against a known vector on a `Blob`; the matcher (numbers, titles, order, covers, transcripts); URL composition (with and without a trailing `/`, `getFeedUrlError` on the composed URL, http only for localhost in development); the self-link cases above and an unchanged corpus snapshot; `lastBuildDate` set by the export function; the zip writer (entries, sizes and CRC read back by a small reader in the test, or `unzip -t` in a `tools/` script; a ZIP64 case built from a fake large `Blob` if the writer allows it).
- Browser (dev server, headless Chrome with `--mute-audio`): drop small fixture files (a 1-second tone in MP3 and WAV, two images, a `.vtt`) with CDP `DOM.setFileInputFiles`; check every field the panel filled; export the zip with CDP download behavior; extract it; serve the folder under `/feeds/` on a sandbox port (4000–4099) or a local port; resolve every URL in the exported feed and compare each body's SHA-256 with the fixture file.
- `/api/pubnotify`, `/api/proxy-feed`, `/api/pisearch` and the hosted-feed GET are intercepted in the browser test (CDP `Fetch`). They are GETs, so `tools/review-screens.mjs`'s non-GET block does not stop them, and the dev server sends `/api` to production. `/api/proxy-feed` also refuses localhost, so the check step is tested with an intercepted response for each case (same bytes, other bytes, 404).

**Stage 2**

- Unit: the request building (headers, `Cache-Control`, `x-amz-acl` only for Spaces, the conditional headers per provider) with a mocked `fetch`; one `aws4fetch` signature checked against an S3 example in AWS's docs (fixed example keys, no secrets); the "Announce the update" trigger passes the feed's `medium` and `guid` to `/api/pubnotify` (the podping hot spot).
- Sandbox, no real provider and no secret: a local S3 server in Docker with `--memory 1g --cpus 1` on a port in 4000–4099. `minio/minio` answered "object not found" on Docker Hub on 2026-12-07; `chrislusf/seaweedfs` and `dxflrs/garage` both had tags pushed that day. The builder picks the one that supports `PutBucketCors` and `If-None-Match`, and records it. Throwaway keys are made inside the container. Checks: the CORS preflight passes with the sample rule and fails without it; uploads land with the right names, `Content-Type` and `Cache-Control`; media skip; the feed conditional write and the `HEAD` compare; the connection test; the key never appears in a request to MSP's origin; the passphrase lock, unlock and forget.
- A real R2 bucket test needs Chad's Cloudflare account and a scoped token. It runs on the Mac mini only (the sandbox holds no secrets), and only with Chad's yes when stage 2 starts. B2, Spaces and AWS ship marked "not tested on the real provider" unless Chad has accounts for a test.

**Stage 3** (in the fork)

- Rust tests against an SFTP server container in the sandbox: upload, temporary names and rename, the folder creation, accept on first use, refusal after the server's host key changes, a server without `posix-rename`.
- The credential store is mocked in tests; the builder checks the macOS Keychain once on the Mac.

## Staged order and Chad's gates

1. **This spec.** Chad approves it (the draft PR stays on hold until then). The first implementation plan (`superpowers:writing-plans`) covers stage 1 only: the web PR and its Desktop port. Stages 2 and 3 each get their own plan at their gate. The `hostUpload.ts` interface is built in stage 2, when it has a first user (my call).
2. **Stage 1, web:** the panel, the zip, "Check my website", the PI auto-fill, behind beta. One PR through the review gate. Then the Desktop port PR with the named hand edits and the zip save.
3. **Stage 2, web:** bucket hosts, R2 first, then AWS, B2 and Spaces. Gate: Chad's yes for a real R2 test on his account.
4. **Stage 3, Desktop:** SFTP, then FTPS.
5. **Later, each a new decision:** MSP-hosted feeds and moves (Chad's open question); songs and art on nostr.build with the feed on MSP hosting (Chad's decision 3; the stage is not chosen); publisher catalog feeds in the layout; multipart uploads; bucket uploads in the Desktop App (through Rust, which needs no CORS, or the webview with the Tauri origins); a list of unused files to clean up; a CSP for MSP's pages.

## Not in scope

Webhooks; Git-host OAuth; a web relay that holds passwords; plain FTP and implicit FTPS; a CORS proxy; pulling media from other hosts; transcoding; chapters files; deleting files on the artist's host; site builders without file hosting (copy and paste stays); DNS or domain setup for the artist; MSP-hosted feeds and every kind of move (open, Chad decides); Wasabi.

## Risks and unknowns

- **Every CORS step is from docs, not tested.** In particular: B2's `s3_head` name, Spaces' signing region, and whether R2 accepts `*` in AllowedHeaders (the samples avoid it).
- **Browser limits:** the size of a `Blob` zip in Safari and Firefox; the speed of streamed SHA-256 on a large WAV album. The builder measures both and adjusts the 2 GiB line.
- **The artist uploads the `.zip` itself** instead of its contents, or into the wrong folder. The check step's 404 text names the folder; the export dialog says it in one sentence.
- **Bucket errors with no CORS headers:** R2 documents an expired presigned URL's 403 without CORS headers; a 412 or a 403 may come back the same way, and the browser then sees only a network error. After a failed write that passed its preflight, MSP takes a `HEAD` to learn what happened before it tells the artist anything.
- **A host that refuses the check's query string** or blocks MSP's User-Agent: the check falls back to the plain URL and says the result may be cached.
- **NIP-44 to one's own key** is not a documented pattern, and NIP-07 `nip44` is optional. The passphrase stays the baseline.
- **The Desktop fork:** every stage needs named hand edits in diverged files, and a new npm dependency lands in the fork first.
- **Unicode and case:** the name rules make every name ASCII and lower case; a builder who loosens them must test NFC/NFD and a case-sensitive host.

## Left to the builder

- The module and component names, the zip writer, the exact copy of every message.
- Whether the match table also offers extra images and alternate versions (FLAC beside MP3) in stage 1, or later.
- The Argon2id settings or PBKDF2, from measurement.
- The local S3 server image and the SFTP server image for the sandbox.
- Where cPanel and DreamHost show an SSH host key fingerprint, for the help text.

## Sources

- MSP-2.0 at `d05be40`: `src/components/modals/SaveModal.tsx`, `src/utils/xmlGenerator.ts`, `src/utils/hostedFeed.ts`, `src/utils/verifyFeedUrl.ts`, `src/utils/linkCheck.ts`, `src/utils/mediaProbe.ts`, `src/types/feed.ts`, `src/store/feedStore.tsx`, `api/pubnotify.ts`, `api/proxy-feed.ts`, `docs/claude/hosting-and-indexing.md`, `docs/claude/save-modal-and-beta.md`, `docs/claude/desktop-fork.md`.
- MSP-2.0-Desktop-App at `1033ff6`: `src-tauri/src/main.rs`, `src/utils/backup.ts`, `package.json`.
- Music Index Studio at `68a1176`: ADRs 0013, 0032, 0040, 0046, 0047, 0136, 0184, 0287, 0299.
- Provider docs, read 2026-12-07 (each fact above marked "from docs" is from these):
  - Cloudflare R2: https://developers.cloudflare.com/r2/buckets/cors/ , https://developers.cloudflare.com/r2/buckets/public-buckets/ , https://developers.cloudflare.com/r2/api/s3/api/ , https://developers.cloudflare.com/r2/api/tokens/ , https://developers.cloudflare.com/r2/examples/aws/aws4fetch/ , https://developers.cloudflare.com/cache/concepts/default-cache-behavior/
  - AWS S3: https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html , https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html , https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html
  - Backblaze B2: https://www.backblaze.com/docs/cloud-storage-cross-origin-resource-sharing-rules , https://www.backblaze.com/docs/cloud-storage-enable-cors-with-the-cli , https://www.backblaze.com/apidocs/s3-put-object , https://www.backblaze.com/docs/cloud-storage-application-keys
  - DigitalOcean Spaces: https://docs.digitalocean.com/products/spaces/how-to/configure-cors/ , https://docs.digitalocean.com/products/spaces/reference/s3-compatibility/ , https://docs.digitalocean.com/products/spaces/how-to/manage-access/ , https://docs.digitalocean.com/reference/api/spaces/
  - Wasabi: https://docs.wasabi.com/apidocs/authentication-with-s3-api , https://wasabi.com/pricing/faq , https://docs.wasabi.com/docs/making-files-public-when-using-trial-accounts
  - Browser CORS: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Headers , https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Expose-Headers
- Libraries: https://github.com/mhart/aws4fetch (1.0.20), https://crates.io/crates/russh (0.66.1), https://crates.io/crates/russh-sftp (4.0.0), https://crates.io/crates/ssh2 (0.9.7), https://crates.io/crates/suppaftp (13.1.0).
- NIPs: https://github.com/nostr-protocol/nips/blob/master/07.md , https://github.com/nostr-protocol/nips/blob/master/46.md , https://github.com/nostr-protocol/nips/blob/master/96.md
- nostr.build, read 2026-12-07: https://nostr.build/.well-known/nostr/nip96.json , and a CORS preflight to https://blossom.nostr.build/upload . Blossom: https://github.com/hzrd149/blossom
