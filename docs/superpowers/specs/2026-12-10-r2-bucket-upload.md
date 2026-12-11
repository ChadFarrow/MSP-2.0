# Bucket upload, R2 first (stage 2 of the host-connect plan): design as built

Date: 2026-12-10. Builds stage 2 of `2026-12-07-host-connect-design.md` (PR #207, on hold), R2
first, with the parts of stage 1 it needs (file drop, file-to-track matching, URL, size and
duration fill), and grows it into one S3-compatible connector with host presets. The agent
reference is `docs/claude/bucket-upload.md`; the host list for people is
`docs/hosting/s3-compatible-hosts.md`.

## What the artist does

Chad's words of the flow: make the Cloudflare R2 account, get a key, connect it to MSP, and then
upload the art and music right on MSP, "like they would any other site".

1. Beta Features on; **☁️ My storage** in the menu, or **Connect my storage** in the album editor's
   **Upload to my own storage** (since 2026-12-11 the connection is a window of its own, apart
   from the album form, in three numbered parts: addresses, key, keep the key; Chad found the
   first flat form confusing).
2. Pick the host from a list of cards (Cloudflare R2 first, marked as the suggested free choice;
   each card shows the price and the one limit to know), follow the shown
   setup steps (public address, the CORS policy to paste, a key for this one bucket), paste the S3
   address, the public address and the key. MSP writes a test file with the key and reads it back
   from the public address before it keeps anything.
3. Drop the album folder (or pick files; a single works too). Songs go to tracks in natural
   file-name order (2 before 10); the artist fixes any row. Upload.
4. Publish the feed. Optionally tell Podcast Index.

## R2 facts, read 2026-12-10 (updates the #207 spec)

- Keys: R2 → Overview → Account Details → API Tokens **Manage** → **Create Account API token** (or
  User API token). Permissions: Admin Read & Write, Admin Read only, **Object Read & Write**, Object
  Read only; the Object ones can be limited to chosen buckets. The secret shows once.
- S3 endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, jurisdiction hosts `.eu.`,
  `.fedramp.`, `.us.`. Region `auto` (empty and `us-east-1` alias to it).
- PutObject honours `If-Match` / `If-None-Match` atomically (412 `PreconditionFailed`), and stores
  `Cache-Control` and `Content-Type`.
- A CORS change takes up to 30 s. An expired presigned URL's error has no CORS headers (MSP uses
  no presigned URLs).
- The `r2.dev` address is rate-limited and uncached, for development only.

## Decisions, and where they differ from #207

| Topic | #207 plan | Built |
| --- | --- | --- |
| Hosts | R2 first, then Spaces and others in later stages | One S3-compatible connector with presets: R2 (suggested), Amazon S3, Backblaze B2, DigitalOcean Spaces, Google Cloud Storage, Hetzner, Scaleway, Tigris, Vultr, MinIO, and "Other". Each checked against its own docs; Wasabi, Linode/Akamai and IDrive e2 fail (no public read for new accounts, or no CORS) and are listed with the reason. |
| Signing | a library (aws4fetch) | Own SigV4 with WebCrypto (`s3Sign.ts`, AWS test vectors): no new dependency, so nothing to port to the desktop fork's lockfile. |
| Key at rest | encrypted in IndexedDB | PBKDF2-SHA256 600k + AES-256-GCM under a passphrase, AAD = the bucket address; or memory only. Locks after 15 min and on reload. Never on MSP's server. |
| New computer | NIP-44 backup | A clear message (the key lives in one browser; paste it again). NIP-44 backup is later. |
| Verifying | through a server proxy | Straight from the browser: the public feed and each file are read back from the public address (CORS allows GET for every origin). No new `/api` route. |
| CORS | read-only rule plus an MSP-origin write rule | One rule for every origin, GET/HEAD/PUT, signing headers listed by name, ETag exposed. Works the same on every host, on preview and local origins, and with CDN caches; a write still needs the signature. |
| Overwrites | conditional writes | Conditional writes where the host honours them (probed at connect); read-then-write where it does not (B2, Spaces, GCS, Hetzner, Vultr per their docs), with a notice. Media names are content-coded, so they are never replaced. |
| Track order | match by track number or name | Natural sort of file names, no matcher; the artist fixes rows (bob/Chad, 2026-12-10). |
| `r2.dev` | refuse | Allowed for a test, with a warning; Podcast Index is refused for it. |
| Feed place | one feed per album | `<slug>.xml` next to the `<slug>/` folder, as the R2 guide; `atom:link rel="self"` in the feed. |
| CSP | — | `Content-Security-Policy` on the app page: `script-src 'self'` (the guard while a key is unlocked), `connect-src 'self' https: wss:`. |

## Not in this change

- The publisher feed / combined page (one Publish for the album and the publisher feed): a
  separate PR, after this one.
- Multipart uploads (files over 5 GB are refused).
- The desktop app: the panel says to use the web app; SFTP is its stage 3.
- A real R2 bucket (or any real host) in tests: the sandbox has no key of Chad's. The tests use a
  local S3 server (versitygw, `tools/local-s3.mjs`).
