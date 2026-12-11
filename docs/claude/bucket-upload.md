# Upload to my own storage (beta): agent reference

Read this before changing `src/utils/{s3Sign,bucketHost,bucketProviders,bucketKeys,bucketUpload,bucketFiles,bucketFeed,bucketPublisher}.ts`,
`src/components/BucketUpload/**`, `tools/local-s3.mjs` or the `Content-Security-Policy` in `vercel.json`.

The beta "Upload to my own storage" lets an artist connect their own S3-compatible bucket
(Cloudflare R2 first, as the suggested free choice) in the "☁️ My storage" window, then drop an
album folder in the album editor's section of the same name and publish the feed next to the files. Everything happens in the browser: MSP's server never sees
the key, the files or the requests. The design record is
`docs/superpowers/specs/2026-12-10-r2-bucket-upload.md`; the list of hosts for people is
`docs/hosting/s3-compatible-hosts.md`.

## Flow

1. **Connect** (`BucketConnect.tsx`, inside `StorageModal.tsx`): the window opens from the
   hamburger menu ("☁️ My storage", beta only) and from the album section's "Connect my storage",
   "Unlock my storage" or "Storage settings" button. The section itself shows only one line about
   the bucket. Step 1 is one card per host (`BUCKET_PROVIDERS` order: name, `cost`, `caveat`;
   R2 first and marked suggested). Step 2 is the form for the picked host, with "Change host" back
   to the cards. The form stays mounted (`hidden`) in step 1, so the uncontrolled key fields keep a
   pasted secret across a host change: Cloudflare shows a secret only once. The form has three
   numbered parts in the order the artist meets the values at the host: 1. the bucket's addresses (S3 and public; a preset's `addressesWhere` says where), 2. the
   key (`keyWhere`), 3. "Keep the key in this browser?" (off by default: memory only, no
   passphrase). After a connect or an unlock the window stays open and shows the connection
   (bucket, Lock, Forget, Done): opened from the menu, in Video or Publisher mode, nothing else
   would show that it worked. The
   artist pastes the S3
   address, the public address and a key. `checkConnection()` writes `msp-connection-check.txt`
   with a signed PUT, probes `If-None-Match` / `If-Match` on the same file, then reads it back from
   the public address. The key is saved only after that works.
2. **Album folder** (`SlugStep` in `BucketUploadSection.tsx`): one folder per album, named from the
   title; the feed is `<slug>.xml` next to it. The folder name is fixed once a feed is published
   from this browser (placement in localStorage `msp-bucket-placements`) or the album's feed
   carries a self link under this public address.
3. **Songs and art** (`BucketFiles.tsx`): a folder pick (`webkitdirectory`), files, or a drop (a
   dropped folder is walked with `webkitGetAsEntry`). `planFiles()` drops junk (`.DS_Store`,
   `Thumbs.db`, `._*`, empty files), sorts by `naturalCompare` (2 before 10), maps song *i* to track
   *i* (new tracks after the last one), and picks the cover by name (`cover`, `folder`, `front`, …)
   or the first image. The artist can change every row. Before any byte goes out, MSP reads
   `<slug>.xml` in the bucket: another album's feed there stops the upload.
4. **Upload**: media names are content-coded, `<stem>.<sha256[0:8]>.<ext>`. A public HEAD with the
   same size, or a 412, means "already there". Then `uploadActions()` dispatches by **track id**,
   looked up at dispatch time (rule "Async writes dispatch by stable id"): URL, length, type,
   duration (title only when empty), album art.
5. **Publish** (`BucketPublish.tsx`): the Save gate (`getSaveBlockers('publish')`), then
   `buildBucketFeedXml()` (fresh `lastBuildDate`, `atom:link rel="self"`), then `writeFeed()`:
   `If-None-Match: *` the first time, `If-Match: <last ETag>` after. A 412 reads the feed there:
   the same `podcast:guid` asks "Replace it?", another one refuses. After the write MSP reads the
   feed and every file back from the public address.
6. **Tell podcast apps**: `/api/pubnotify` with `podcastIndexNotifyQuery()` (always a `medium`, the
   podping hot spot). Blocked for a hidden feed (`itunesBlock`), a test-only address (r2.dev), an
   address that is not https, and any `getFeedUrlError()`.

Media first, the feed last, every time: an app reading the feed mid-upload never meets a file the
bucket lacks.

## Artist feed (`publisher.xml`, `bucketPublisher.ts`)

The Publish step can also write the artist's publisher feed, at the fixed key `publisher.xml` in the
bucket root (`PUBLISHER_FEED_KEY`), listing every album MSP published there. One Publish writes both.

- **What comes from where** (header of `bucketPublisher.ts`): title and author are the artist name
  (default: the album's Artist/Band), the image is the artist image (default: the album art), the
  description is typed (the album has none, and the publisher Save gate needs one). Language, link
  and owner come from the first album. No value block: the feed is listed, not played, and an empty
  recipient row would fail the Save gate.
- **Order of a Publish with the switch on**: read `publisher.xml` (signed GET, past every cache) →
  refuse a file that is not a publisher feed (`readArtistFeed` → `other`) → refuse an existing feed
  read without an ETag (a CORS policy that hides it: every conditional write would end in a
  conflict) → refuse an album that names another publisher (`albumLinkTo` → `other`: a GUID that is
  not this feed's, or a URL-only publisher that is not this feed's address; MSP never overwrites
  another claim, as in `docs/claude/publisher-catalog.md`) → set the album's `<podcast:publisher>` (`withPublisherLink`,
  keeps a stated role) → `upsertAlbum` (adds at the end, or refreshes the row in place, keeping its
  GUID spelling, role and pin) → the publisher Save gate → album feed write → only after that the
  artist feed write, `If-Match` the ETag read a moment before (`If-None-Match: *` for a new one).
  The album's new publisher link is dispatched to the editor only after its feed is written.
- **A conflict on `publisher.xml`** (another browser or tool wrote it between the read and the write)
  leaves the album feed published and asks for Publish again; the next read adds the album. The
  artist feed is never replaced blind. A thrown error on that write says the same ("The album feed
  is published, but…"), never "not published".
- **No album folder may be named `publisher`** (`RESERVED_SLUGS` in `bucketFiles.ts`): an album feed is
  `<slug>.xml` at the bucket root, so an album titled "Publisher" would take `publisher.xml` before
  the artist feed. `albumSlug()` makes `publisher-album`, and the field refuses the name; pinned in
  `bucketFiles.test.ts` against `PUBLISHER_FEED_KEY`.
- **A link to this bucket's `publisher.xml` is always this artist feed**, whatever GUID it carries:
  `albumLinkTo` checks the address first. The first Publish links the album to a new GUID before
  `publisher.xml` exists; when that write fails, or another tab creates `publisher.xml` first, the
  GUID is in no feed. Checked by GUID first, that link read as "another publisher" and locked the
  album out of its own artist feed (found by the review gate; pinned in `bucketPublisher.test.ts`).
- **The fields** come from the read when the panel opens. Publish writes them over the feed's own,
  so an edit made on another computer after this panel opened is replaced (If-Match covers only the
  moment between Publish's own read and its write). One artist per bucket makes this rare.
- **The GUID**: a new artist feed gets `crypto.randomUUID()`, once per mount; after that the GUID is
  read back from `publisher.xml`, so every album and every computer uses the same one.
- **Tell podcast apps** sends the album first, then the artist feed with `medium=publisher`, so a
  failure on the second never hides the first result.
- **The switch** is on by itself when the bucket already has an artist feed (the fields fill from
  it), off otherwise, and disabled while the bucket is read.
- **Feed updates** (`src/data/feedUpdates.ts`, version 2, beta, album): the "Show me" button opens
  the panel's Section (`section-bucket-upload`). Not `section-publisher-feed`: that id is the album
  editor's own "Publisher Feed (Advanced)" section. The fieldset inside the panel is
  `bucket-artist-feed`; it exists only once the panel is connected, so it can not be the target.

## Security model (the key is the artist's)

- **Signing** (`s3Sign.ts`): SigV4 with WebCrypto, Authorization header only (no presigned URL in
  any address bar, log or Referer). The secret becomes a **non-extractable** HMAC key of
  `"AWS4" + secret`; the raw string is dropped. AWS test vectors pin the signer.
- **Where requests go**: a known host accepts only its own S3 hosts (`readEndpoint` per preset),
  so a typo can not aim signed requests elsewhere. "Other S3-compatible storage" takes any https
  host: the artist names their own. The secret never leaves the page either way, and SigV4 signs
  the `host`, so a signature made for one host is useless at another. Every signed fetch uses
  `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `redirect: 'error'`, `cache: 'no-store'`.
- **At rest** (`bucketKeys.ts`): IndexedDB `msp-bucket-keys`, sealed with PBKDF2-SHA256 (600,000
  rounds, 16-byte salt) + AES-256-GCM; the additional data is `sealContext(target)` (endpoint,
  bucket, public address, and the addressing and region when they are not the defaults), so a
  record edited to point somewhere else does not open. Passphrase: 10 characters minimum. Or no
  storage at all ("Remember" off): memory only.
- **In memory**: one session object; it locks after 15 minutes without an upload and on reload.
- **Inputs**: the key ID, the secret and the passphrases are uncontrolled inputs. Their values
  never enter React state or a `value` attribute (no CSS-selector exfiltration), and the form is
  reset after use.
- **Errors**: `BucketError` messages carry only the S3 `<Code>` word, never a body, a header or a
  URL with a signature.
- **Never on MSP's server**: no `/api` route receives the key or the files; a new computer needs
  the key pasted again (the panel says so when the album looks bucket-hosted). NIP-44 key backup is
  a later step and not built.
- **CSP** (`vercel.json`, every path but `/api/`): `script-src 'self'` is the guard that matters
  while a key is unlocked: no inline script, no `javascript:` URL, no injected `<script>` runs.
  `connect-src 'self' https: wss:` has to stay wide (media size probes, feeds, Blossom, Nostr
  relays and the artist's own bucket host), so it is not the guard. `contentSecurityPolicy.test.ts`
  pins the strict parts. The build has no inline script and no `eval`; keep it that way, or the page
  goes blank in production. The Vercel preview toolbar is blocked by this policy, on purpose.
- **CSP on `/api`** (`vercel.json` rule `/api/(.*)`, and set in `api/proxy-feed.ts` and
  `api/hosted/[feedId].ts` themselves): `default-src 'none'; sandbox` plus `nosniff`. The app
  page's policy does not cover `/api`, and `/api/proxy-feed` serves any third-party feed's bytes
  from MSP's origin: opened as a document, an `<?xml-stylesheet?>` or an XHTML script element in it
  would run beside the app's storage (the sealed key, hosted edit tokens, the email session).
- **Web only**: the desktop app shows a note instead of the panel (`isDesktopApp()`), its own
  `Editor.tsx` never mounts it, and `BetaBanner` hides the item there. `BucketPublish.tsx` calls
  `/api/pubnotify` through `apiFetch()` (`src/utils/api.ts`), so a later port needs no change there;
  the key vault and the CSP still need a look before the panel goes to the fork.
- **What it can not stop**: a script that runs in the page while the key is unlocked can use it.
  That is why the panel asks for a key scoped to one bucket, and why the lock is short.

## Hosts (presets)

`bucketProviders.ts` holds one preset per checked host; the rest of the code is shared. A preset
says how to read the pasted S3 address (path or virtual-hosted style, region from the host),
`addressing`, `publicAcl` (Spaces, Scaleway and Vultr make files public one by one, so MSP sends
`x-amz-acl: public-read`; AWS refuses ACLs on new buckets, so it must stay off there), the public
address rules, how CORS is set (`json`: paste in a dashboard; `cli`: one `aws s3api
put-bucket-cors` command), the key steps and a price line with the date it was read.

**Adding a host:** check its own docs first for (1) bucket CORS that allows signed PUT/HEAD/GET from
any origin and exposes ETag, (2) a public read address with no auth, (3) a key that can be limited
to one bucket. Add the preset, a case to `bucketProviders.test.ts`, and a row to
`docs/hosting/s3-compatible-hosts.md` (a test fails while the doc misses a preset's name). A host
that fails goes in that doc's "Hosts that do not work" list with the reason, not in the code.

**Conditional writes are probed, not assumed.** Only some hosts document `If-None-Match` /
`If-Match` on PutObject (R2, AWS, Scaleway). `checkConnection()` tries both on its own check file;
a host that ignores them (writes anyway), refuses them (an error such as 501) or whose CORS blocks
the header gets `conditionalWrites: false`, and `writeFeed()` then reads the feed first and
compares guid and ETag. That read-then-write can lose a race the conditional write would catch; the
panel tells the artist.

**CORS:** one rule, `AllowedOrigins: ["*"]`, GET/HEAD/PUT, the signing headers listed by name
(`Access-Control-Allow-Headers: *` never covers `Authorization`), ETag exposed. One rule, so the
answer never depends on how a host orders rules, and a CDN-cached response always says `*`.

## Tests

- Unit: `s3Sign.test.ts` (AWS vectors), `bucketHost.test.ts`, `bucketProviders.test.ts`,
  `bucketKeys.test.ts`, `bucketUpload.test.ts` (conditional and read-first paths, ACL, virtual
  addressing, the probes), `bucketFiles.test.ts`, `bucketFeed.test.ts` (the podping `medium`),
  `xmlGenerator.test.ts` (the self link; output without it is byte-identical),
  `contentSecurityPolicy.test.ts`, `bucketPublisher.test.ts` (the artist feed: new, add, refresh in
  place, the Save gate, the link back, another publisher refused, the `publisher.xml` reader).
- Local S3 server: `tools/local-s3.mjs` (its header has the `docker run` line; versitygw, region
  `auto`, ports 4000-4099 in the sandbox, `--memory`/`--cpus` limits). It refuses any host but
  localhost. `setup` makes the bucket, the CORS rule and public read; `check` proves the preflight,
  both conditional headers (412), an ACL write and a public read.
- Browser: `tools/e2e-bucket-upload.mjs` (75 checks: the menu item and the window, the host cards
  and "Change host" with a typed key kept and its note, the three parts,
  connect, wrong key and wrong public address,
  folder upload and order, fills, publish, conflict and "Replace it", lock/unlock/reload, a folder
  of another album, Forget, the new-computer note, the "Other" host with region and ACL, and that
  the key ID reaches only the bucket host and the secret no request at all). Its header has the
  steps. A development build accepts `http://127.0.0.1` / `localhost` as the S3 and public
  address for every preset. To write your own: drive it with CDP (`docs/claude/browser-testing.md`), muted Chrome,
  `DOM.setFileInputFiles` with a folder for the folder input. Answer every `/api` request locally:
  `pubnotify` and `pisearch` would reach production. Record every request and check that the key ID
  goes only to the bucket host and the secret goes nowhere.
- Not testable here: a real R2 bucket (and every other real host), the dashboards, Safari and
  Firefox folder picks, phones.

## Lessons

- The first panel put the host connection (two addresses, two key values, a passphrase twice) in
  one flat list inside the album form, and the artist who tested it on a real R2 bucket found it
  confusing (Chad, 2026-12-11). The connection is set once per browser, not per album: it lives in
  the "My storage" window, in numbered parts that follow the host's own pages. Keep album steps
  and host settings apart.
- The app page's CSP left out every `/api` path, and one of them (`proxy-feed`) serves foreign
  bytes from MSP's origin: a key guarded by the page's CSP was reachable from a crafted feed opened
  through the proxy. Pinned by `contentSecurityPolicy.test.ts` (the `/api` block) and
  `proxy-feed.test.ts`.
- `App.tsx` keys the whole `Editor` on the album's `podcastGuid`, so New, an import and a new GUID
  remount every section, this panel included: its folder, picked files and publish state start
  again by themselves. A builder misread this and added a second key on `ConnectedSteps` (removed);
  a test that holds a DOM handle across New holds a detached node, so look the section up again.
- A host that answers a conditional PUT with 412 and the read after it with 404 made `writeFeed`
  recurse on billed requests: it now tries once more, then stops.

- The app's first mount writes the beta flag back to storage, so a test that sets
  `msp-show-beta` after the page loaded loses it: set it with
  `Page.addScriptToEvaluateOnNewDocument`.
- The editor saves the album to localStorage after a delay. A test that changes a field and reloads
  at once tests the old value: wait until storage holds the new one.
- versitygw started with `--region auto` refuses a bucket create without a
  `CreateBucketConfiguration` that names `auto` (`IllegalLocationConstraintException`), and it
  refuses a signature for another region (`AuthorizationHeaderMalformed`); MSP signs R2 requests
  with `auto`.
