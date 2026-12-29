# API security

Read before changing anything in `api/` that fetches a user-supplied URL, rate-limits, sets CORS or handles auth, before adding a feed-URL input that submits to Podcast Index (PI) or podping, and before bumping a dependency.

## Dependencies

- `fast-xml-parser` is the only dependency that parses untrusted input (any host's feed, in the user's browser), so its advisories are urgent. Build-tool advisories (`rollup`, `postcss`, `esbuild`, `tar`) never reach the app; don't force them through.
- Update one package at a time, check the lockfile diff size, run `npm run build` after each (a bulk toolchain update once broke `tsc`; `npm ci` recovers). Prefer updates inside the semver range.
- Not even a plain `npm audit fix` (no `--force`): on 2026-12-10 it lifted `@vercel/node` 5.5.16 → 5.10.2 (a 2,230-line lockfile diff, 36 packages removed), and over the old `node_modules` it deleted `.bin/tsc` — the Vercel build trap in `CLAUDE.md` "Deployment". Use `npm update <pkg>` for each advisory, and check `node_modules/.bin/tsc` after it.
- Code must work across the whole `^` range: the Desktop App fork's lockfile resolves it differently. Library hooks take exactly the documented arguments (the one-argument `sha256` hook in `api/_utils/adminAuth.ts`: `@noble/secp256k1` 3.1 passes two, and the extra `undefined` failed every NIP-98 signature).
- A bump does not reach the fork intact (the sync keeps the fork's lockfile, `npm ci` fails). Port it to the fork before the upstream PR merges.

## Known open issues

- NIP-98 (`api/_utils/adminAuth.ts`) checks kind, a ±300 s window (`Math.abs`: future events pass) and the signature, never the `u`/`method` tags the client sends, and has no nonce: one event replays across endpoints and verbs. `api/admin/challenge.ts` mints a challenge nothing checks.
- `POST /api/hosted` is unauthenticated and unlimited; `feedId` is the client's `podcastGuid`, so a squatter can 409 the real owner forever.
- The admin branch of `api/hosted/[feedId].ts` skips `isValidFeedId`; with the replay above, that allows blob writes outside `feeds/`.
- Async handlers that `await` and then dispatch by array index can hit the wrong row after a reorder (`handleRefreshArtwork` in `CatalogFeedsSection.tsx`). Dispatch by stable id.
- `GET /api/hosted/` reads every feed's meta file to find the caller's own, and accepts NIP-98 from any pubkey.

## Fetching a user-supplied URL

`/api/verify-feed-url`, `/api/media-size` and `/api/proxy-feed` have no domain allowlist, because musicians self-host on domains no list covers. Don't collapse them: `verify-feed-url` returns a verdict and never the bytes (tests assert it; returning content would make it an open SSRF proxy), while `proxy-feed` returns only feed-shaped, capped bytes with a forced content type.

- **`_utils/urlSafety.ts`**: `assertPublicHttpUrl()` checks protocol, `isPrivateHost()`, then every DNS-resolved address (stops a public hostname pointed at `169.254.169.254`). `isPrivateHost()` runs its IPv6 prefix tests (`fc`, `fd`, `fe80:`) only when the host contains a colon; ungated, they refuse `fdrecords.com` or `fcc.gov`. Resolved IPv6 is checked in `isPrivateAddress()`.
- **`_utils/safeFetch.ts`** (shared transport): `safeFetchFollow()` walks redirects with `redirect: 'manual'` and checks every hop (default 5 hops). It strips userinfo from every redirect target, because `new URL(location, current)` keeps it and Node's fetch sends it as `Authorization`. `readCapped()` returns `{ text, truncated }`; a caller that returns bytes must refuse on `truncated`. It makes no policy decisions (a 503 is `ok: true`); don't add any, and keep the no-bytes rule in `feedProbe.ts`.

### `api/proxy-feed.ts`

Seven guards replaced the old allowlist; dropping one of 1-6 reopens an SSRF read primitive, dropping 7 lets third-party bytes run in our origin: (1) per-hop `assertPublicHttpUrl`; (2) `MAX_BODY_BYTES` 4 MB, oversize refused with 413, never truncated; (3) feed sniff (`<rss`/`<feed`/`<channel`) within `SNIFF_WINDOW` 64 KB before any byte is written; (4) fixed outbound headers, userinfo rejected; (5) no upstream header echoed, `Content-Type: application/xml` plus `nosniff` forced (echoing `text/html` is stored XSS on our origin); (6) `proxy-feed:` rate limit; (7) `Content-Security-Policy: default-src 'none'; sandbox`, as hosted feeds get, because XML can carry script too.

- 4 MB sits under Vercel's 4.5 MB response ceiling; above ~4.4 MB the user gets Vercel's opaque error instead of MSP's 413. Large feeds use the client's direct fetch.
- `MAX_REDIRECTS` 10: shared hosting chains http, https, www, slash, CDN, region.
- Widen `SNIFF_WINDOW` only with evidence: more bytes, more room to hide a marker.
- Own CORS allowlist (MSP hosts, `https://*.vercel.app`, local Vite); a wildcard makes MSP an open RSS relay.
- No `getFeedUrlError()`: those rules are about PI submission, not fetchability.
- Error codes are mirrored by `CODE_MESSAGES` in `src/utils/xmlParser.ts`.
- `TIMEOUT_MS` 8 s fits Vercel's default duration; raise `maxDuration` in `vercel.json` with it.
- Residual: DNS rebinding between the check and `fetch`. Fix is an undici `Agent` whose `connect.lookup` pins the checked IP; guard 3 bounds it.

### `api/media-size.ts`

- Returns `{ bytes, type }` and nothing else: no body, status, final URL or other header. Every failure, a private address included, is the same `{ bytes: null, type: null }`, so the answer says nothing about what is there.
- One `GET` with `Range: bytes=0-0`, never HEAD (a signed S3 link answers HEAD with 403). The total comes from a 206's `Content-Range`, or from `Content-Length` of a 200 when the host ignores the range. The body is cancelled unread.
- Only a media or generic download `Content-Type`, or none, counts: an HTML or JSON page is not the file. A compressed body has no usable length.
- Restricted CORS (the desktop app's origins are in the list), userinfo refused, 8 s deadline, `no-store` so Check again asks the host again. The client (`src/utils/mediaSizeApi.ts`) stops asking after a 429 until `Retry-After`.

### `api/storage-connect.ts`

"Connect Cloudflare" on "Add your songs" (`/add`): the artist signs in at Cloudflare, and MSP makes a bucket and a small program (a Worker), both named `msp-music`, in **their** account. The songs then go from the browser to that Worker; no file passes MSP.

- **The token is the danger.** Its scopes (`account-settings.read workers-r2.write workers-scripts.write`) reach every bucket and every Worker of the account, and Cloudflare has no smaller ones. It lives in one request: code → token → set-up → revoke. The set-up has 30 seconds in all, so that the 60 of the function leave time for the revoke, which is tried twice; a refused one goes in the log. Never return, log or store it. `CfError` takes the account number out of its message, because the message goes in the log.
- **PKCE, no client secret.** The browser makes `state` and the verifier (`src/utils/cloudStorage.ts`, `sessionStorage`), and Cloudflare compares the redirect address with the list of the client. No CORS headers: only MSP's own page may call the function.
- **It stops** at more than one account, and at a Worker named `msp-music` without the binding `MUSIC` → `msp-music`: that one is not MSP's, and a live site can be behind it. Also at a bucket `msp-music` that has files in `music/` but no list of MSP in `msp/`, when MSP's Worker is not there: the Worker would make those files public.
- **The Worker** (`api/_utils/musicWorker.ts`) reads and writes only `music/…`, with a plain name and a known type, and `msp/msp-catalog.json` (no HTML, no SVG: its address must not serve a page of a stranger). It has no delete. An upload needs the key and a SHA-256 that fits.
- **The upload key** is new at each sign-in, stays in the page and in the `sessionStorage` of its tab, and the Worker refuses it 12 hours after the sign-in (`UPLOAD_UNTIL`), because MSP keeps no token to take it away. A sign-out ends it at once: the page posts the key to `msp/sign-out` (the key in the body, no header, so that it also works while the page closes), and the Worker keeps its hash in `msp/signed-out` and refuses that key. The page signs out by its button and after 30 minutes without use. It stays signed in through a refresh (Chad, 2026-12-28), so `pagehide` no longer ends the key: a browser does not say if a page closes or only loads again. A closed tab loses its `sessionStorage`. A tab that somebody opens again gets it back, so the time of the last use stands beside the key, and after 30 minutes the page ends the key in place of using it.
- **The page `/add` has its own CSP and `frame-ancestors 'none'`** (`vercel.json`): a script on that page at the moment of the return could redeem the code itself. `connect-src` allows every https host, because each artist has another domain. The rest of MSP has no CSP yet.
- **The artist's domain** (`ownAddress` in `api/_utils/cloudflare.ts`): the artist types it, and MSP attaches `music.<domain>` to the Worker, or `msp-music.<domain>` when the first name is in use. Never the domain itself, which can have a website. Both `override_…` switches of `PUT /workers/domains` stay `false`, so Cloudflare refuses a name that has another Worker or a DNS record. The scopes above are enough, and none of them lists the domains of the account: that is why the artist types it. With nothing typed, MSP takes the address that its Worker already has. It waits 5 seconds after a new address, because a browser that asks too early keeps "no such name" for half an hour.
- `Music.cloud` holds the storage that the artist connected last, and `isDirect()` compares it with the place of the music. The free address and the domain show the same bucket, so a move sends no song again.
- **The move from the free address to the domain** (Chad, 2026-12-27: the one free song goes to Podcast Index, and moves over with a redirect). At each connect MSP writes its newest Worker, with the binding `HOME` when a domain is connected. The Worker then answers a GET or HEAD at `….workers.dev` with a 301 to the same file on that domain. `HOME` comes only from `ownAddress()`, so from a domain that Cloudflare says is attached to this Worker, never from the text of a request. A domain never redirects, and an upload never does. A Worker that is there is replaced only after the domain step, so a failed connect does not take the redirect away.
- **Announce a moved feed at its OLD address first** (`addressFor()` in `src/utils/dropOnline.ts`). Podcast Index has a unique key on the feed address. Its poller records a 301, and the index changes the address of its entry; when the new address is there already as another entry, that change fails (`aggregator/aggrivate/aggrivate.js`, `database/pcapi_schema.sql` and `aggrivator/BOT.md` of Podcastindex-org, read 2026-12-27; the part that runs now is not public). `Catalog.was` holds the feeds that were announced at the free address. The GUIDs and the file names stay the same.
- A new name has no TLS certificate for some minutes, so the page waits for the address (`sendMusic`). That is also why `known` is false for a storage with no `msp/msp-catalog.json`: an artist who corrects a mistyped domain signs in a second time, and the page must go on to the songs, not wait for the new address to find nothing there. The workers.dev address is for tests only (Cloudflare's words), so `/add` sends one song at most there (`isOverFreeLimit`; Chad, 2026-12-24). The page holds this limit, not the Worker: the storage belongs to the artist.
- Cloudflare's dashboard cannot give a client the scope `workers-scripts.write`: it offers `workers-scripts.edit`, which gets a 403 on the upload of a program. Its API can (`PATCH /accounts/{id}/oauth_clients/{client}`). Proven in a real account on 2026-12-24.

### `api/support-check.ts`

- For "Add your songs" (`/add`): do the support link and the Lightning address exist? Returns `{ found: 'yes' | 'no' | 'unknown' }` and nothing else. A private address looks the same as a name that does not exist (`no`).
- A Lightning address is asked at `https://<host>/.well-known/lnurlp/<name>` (LUD-16), as a wallet does before a payment. It never calls the `callback`, so there is no invoice and no payment.
- `no` only when the site says so: a 404 or 410, no DNS, a wallet's `status: ERROR`, Coinos' 500 "User … not found". Everything else (403, a time-out, a sign-in page) is `unknown`. PayPal answers 200 for every name, and Ko-fi answers MSP with 403 (both seen on 2026-12-25).
- The page warns, and "Next" stops once. It never refuses: a wallet service can be down.

### `_utils/feedProbe.ts`

- One probe for `/api/verify-feed-url` and the submit guard, so the warning and the refusal never disagree.
- One preflight, then two walks with `startAlreadyChecked: true`, so a blocked first hop (403 refusal) stays distinct from a redirect into one (verdict `unsafe`, not `blocked`: `blocked` means the host's WAF refused us).
- A bare GET and a ranged GET (`Range: bytes=0-2047`, 206 is success) in parallel; any 401/403/429 means `blocked`. Bot protection scores request shape, so one sample is a coin flip. Keep two probes and keep them different.
- `ProbeVerdict` stays on the wrapper: the endpoint serialises `outcome` verbatim, so a field added to `FeedProbeOutcome` ships publicly.
- `VERIFY_TIMEOUT_MS` 10 s; `GUARD_TIMEOUT_MS` 4 s (a WAF answers at once; only fail-open cases are slow). The guard runs in `pubnotify` (130 s `maxDuration`, then up to four PI calls), `pisubmit` and `podping` (default). Raising it or adding work after it means checking `maxDuration` in `vercel.json`.

**Before and after touching any fetch guard**, run `MSP_FEED_CORPUS=1 npx vitest run api/_utils/feedCorpus.network.test.ts`. Every other test mocks `fetch` and so cannot catch a guard refusing a good feed; this one points the real `proxy-feed.ts` constants at real feeds. A failure may just be a host being down.

## Hardening invariants (don't undo)

- `GET /api/hosted/{id}.xml` sends `nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`: it serves user bytes from the origin whose `localStorage` holds edit tokens and the email JWT, and the CSP blocks `<?xml-stylesheet?>` XSLT. Podcast apps ignore both.
- `getVerifyOrigin()` (`api/auth/magic-link.ts`) accepts `*.vercel.app` only when `VERCEL_ENV !== 'production'`, or `X-Forwarded-Host` could aim a real magic-link email at an attacker's Vercel project.
- `api/feed/[npub]/[guid].ts` follows only an event that verifies (`verifyEvent`, author = the npub in the path, kind 1063, `d` = the GUID), checked for every event a relay sends: never trust a relay to apply the REQ filter. It redirects only to `https`, reads at most 1 MiB per relay message (`ws` defaults to 100 MiB) and 20 messages per relay, and never fetches the URL itself. The URL is the one the npub's owner signed: any https host passes, so the stable URL can lead to any site that owner names. Pinned by `api/feed/[npub]/guid-pointer.test.ts`.
- Free-form secrets (`MSP_ADMIN_KEY`, ingest tokens) use `timingSafeEqualString()`, never `===` or `timingSafeEqualHex` (its `Buffer.from(x, 'hex')` drops non-hex input, so different secrets can match).
- `hydrateFeed()` strips `editTokenHash`; `ownerEmailHash` stays because `ImportModal` reads it.
- `escapeXml` at every interpolation in `xmlGenerator.ts`, attributes too; a type proves nothing (`podcast:medium` is a cast).

## Rate limits (`_utils/rateLimiter.ts`)

One shared `Map`: always prefix the key, or two endpoints share a bucket and one trips on the other's traffic. Per hour unless noted: `pisearch:` 300, `pisubmit:` 30, `pubnotify:` 60, `podping:` 10, `podping-verify:` 60, `verify-feed-url:` 30, `proxy-feed:` 60, `media-size:` 120, `support-check:` 120, `storage-connect:` 20, `place-search:` 30 per 10 min, `feed-guard:` 60, `boost-ingest:` 600, `boost-chart:` 120, `magiclink:ip:` and `magiclink:email:` 5 per 15 min.

- Per warm lambda, not global. They stop casual abuse, not attackers; real limits need shared state.
- No limit: `/api/hosted` and `/api/hosted/{id}` (all verbs), `/api/auth/verify`, `/api/account/feeds`, `/api/feed/{npub}/{guid}` (3 relay sockets), `/api/boosts/coverage`, `/api/admin/*`, `/api/op3check`.

## CORS (`_utils/cors.ts`)

- `applyCors(req, res, { methods, headers?, public? })`: restricted mode echoes an `ALLOWED_ORIGINS` entry (MSP hosts, Tauri webviews, local Vite); `public: true` sends `*`. Call it before the method check so errors carry the header, or browsers report "Failed to fetch".
- Byte-identical to the Desktop App fork's copy (the sync keeps the fork's version of a differing file). Change both together.
- Public: every endpoint the WordPress plugin calls from artists' own domains (`pisearch`, `pisubmit`, `pubnotify`, `podping`, `podping-verify`, `verify-feed-url`, `hosted/index`, `hosted/[feedId]`, `account/feeds`, `auth/magic-link`, `auth/verify`; pinned by `api/cors-public.test.ts`). Safe only because auth is request headers, never cookies; an endpoint that reads a cookie must leave the list. The file's "read-only endpoints only" comment is out of date.
- Never public: `proxy-feed`, `place-search` (it spends MSP's share of OpenStreetMap's search) and the admin and boost endpoints.

## Feed URL validation

`src/utils/urlValidation.ts` is mirrored in `api/_utils/urlValidation.ts`; the `src/api mirror` test requires them byte-identical except the api copy's first 3 lines. Edit one, copy to the other.

- `normalizeFeedUrl()` trims only the ends. Interior whitespace is kept and rejected by `getFeedUrlError()`, which says to rename the file at the host (deleting or `%20`-encoding would guess the filename). `getFeedUrlError()` normalizes internally.
- Whitespace rule is `/\s/`: `new URL()` silently deletes interior tab/LF/CR.
- The apostrophe rule matches all apostrophe shapes (`'’‘ʼʻ＇`); rule order picks the message shown.
- `%27` is not matched: PI stores it and it fetches. These rules are a hard 400 on `pisubmit`, `pubnotify`, `podping`, `podping-verify` and `verify-feed-url`, so any new rule blocks feeds.
- Normalize in `onChange`, not on paste or blur. Handlers re-normalize (`url: rawUrl`, then `normalizeFeedUrl(rawUrl)`), as do `notifyPodping()` and `notifyPodcastIndex()`.

## Reachability: two layers

A clean URL can still 404, or 403 PI's crawler, leaving a blank PI entry while MSP reports success.

**Layer 1, client advisory** (`src/utils/verifyFeedUrl.ts`), in the six manual feed-URL inputs: `SaveModal`, `PodpingModal`, `Editor` publisher URL, `PublisherFeedReminderSection`, `CatalogFeedsSection`, `DownloadCatalogSection`. Never blocking: it warns and sets a bypass latch (`bypassVerify` or a variant) that relabels the button "Submit anyway". Our own outage (network error, non-200 other than 403, bad JSON) returns `ok: true`. Reset warning and latch in `onChange`.

**Layer 2, server guard** (`guardFeedSubmission()`, `_utils/feedReachability.ts`), inline in `pubnotify`, `pisubmit` and `podping`, so it also covers automatic submits with no field (`publisherPublish.ts`, SaveModal's nsite follow-up, the post-hosting ping).
- Refuses only on `blocked` (401/403/429 to either probe) and `not-found` (404/410 to both probes: one 404 beside a 5xx or a timeout is a host in trouble); everything else fails open. Until 2026-12-21 a 404 passed too, and only the advisory layer warned: a program that called `/api/podping` for a missing file got its podping.
- `force` (`wantsForce()`) skips it; on the client it is the bypass latch sent over the wire. Don't add a second refusal state.
- Refusal is 400 `{ error, reachability }`. The client detects it with `isGuardRefusal()` (structural), shows `error` and arms the latch, or the next click is refused again. `GuardRefusal` is duplicated in `verifyFeedUrl.ts`.
- `isMspHostedUrl()` skips MSP hosts and any `/api/hosted/` path (preview deploys).
- A forced submit never reports clean success: `FORCED_SUBMIT_NOTE`, or `PodpingModal`'s own wording.
- Exhausting the `feed-guard:` budget skips the probe, never refuses.
- Endpoint tests `vi.mock` `./_utils/feedReachability.js`, or the guard eats their `fetch` mocks and calls live DNS.

**A new manual feed-URL input needs all five:** `normalizeFeedUrl` in `onChange`; `getFeedUrlError` gating the button; a `verifyFeedUrl` pre-flight with the latch; `force` and `isGuardRefusal` wired to that latch; `normalizeFeedUrl` again at the send site.

`DownloadCatalogSection` re-checks PI with a `piCheckNonce` in the lookup effect, never by editing `publisherFeedUrl` (stamped into every `<podcast:publisher>`). Keep the nonce out of the auto-populate effect, or it restarts polling.
