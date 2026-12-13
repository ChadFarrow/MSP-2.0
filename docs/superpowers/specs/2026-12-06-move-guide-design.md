# Move Guide: Moving a Release to MSP — Design

**Date:** 2026-12-06
**Status:** Draft for Chad's approval. Not live, and not to go live until Chad says so.
**Branch:** `docs/move-guide-design` (from `master`)

## Why

Artists have releases on another host and want them on MSP. A platform that writes the feed for the artist (Wavlake is the main one) is changing its business model, so more artists may move (Chad, 2026-12-06). MSP has no guide for this, and a wrong move makes duplicates in Podcast Index. Chad tried it once with the same GUID, expecting the artist to take the old copy down. The artist kept it up, and Podcast Index now has several rows for one GUID.

What the research found (sources below):

- The namespace says a `podcast:guid` is assigned once and follows the podcast to a new host (`podcast-namespace/docs/tags/guid.md`). `remoteItem` points by `feedGuid` and `itemGuid` (`docs/tags/remote-item.md`). So a real move keeps both, and playlists and publisher feeds need no change.
- A platform feed cannot carry `newFeedUrl` (the artist cannot edit it; the namespace has no such tag, Apple's is `itunes:new-feed-url`).
- Podcast Index keeps one row per feed URL. It did not merge rows with one `podcast:guid` in the one case checked (Strange Love, three rows, 2026-12-06). Its API has no call that moves a feed. Whether it merges on request is not known (a question to `info@podcastindex.org` is drafted).
- If the artist keeps the old release up, a copy with the same GUID is ambiguous for apps. A copy needs new GUIDs and is then a separate release.

## What Chad decided (2026-12-06)

- A separate part of the site, for example `musicsideproject.com/move`, so it does not confuse the current site.
- Not live yet. Plan it now.
- The page asks the artist if they are moving the release or putting the same release in a second place. The choice is the artist's. MSP discourages two places, and says why.
- General words: "moving from one host to another". The page never names a host. The artist types in the old feed address.

## Goals

1. An artist who moves a release leaves with the same feed GUID and item GUIDs, their own payment address, and no link to the old host in the new feed.
2. An artist who puts the same release in two places knows, before they start, what a new GUID costs them.
3. The page tells the truth about Podcast Index: the old row stays until the old feed ends. It promises no merge.

## Non-goals

- A tool that does the move (phase 2, below).
- Naming any host. Studying or copying Music Index Studio (it is AGPL; this repo is MIT).
- Changing the editor, the parser or the hosting API.
- Proof that the importer is the artist (below, "Not solved").

## Anti-goals (a failure even if it works)

- The page tells a "keep both" artist to keep the GUID.
- The page tells an artist to link to the old host's audio files.
- The page says "no duplicates" or "Podcast Index will merge it".
- The page is reachable from the current site's menu or found by search engines before Chad says go live.
- The Wavlake name, logo or terms appear.

## The page

One path, one question first.

```
Move a release to MSP

Is this release moving, or will the same release stay where it is too?
( ) Moving: the old copy will come down
( ) Staying in both places
```

**You need (both paths):** the address of the old feed; your own payment address (a Lightning address), or none; your audio files and cover (the original files, not the old host's links); a place to host the audio.

**Moving (keep the GUIDs):**
1. Open MSP and use Import, with the old feed address. Do not use New then Use Template: it makes new GUIDs.
2. Check that the feed GUID is the one of the old feed. Do not press any "new GUID" button.
3. Put your own payment address in the album and in each track that has its own payment block.
4. Remove everything that points to the old host: the publisher link, the owner email, the website link.
5. Upload your audio and cover to your host. Replace each audio address. Do not link to the old host's files: they break when the old host removes them.
6. Save and host. MSP tells Podcast Index the new address.
7. Take the old release down, or ask the old host to. Until then, Podcast Index shows two rows with one GUID, and an app may pick either one. This ends when the old feed stops answering.
8. Check: look up the GUID in Podcast Index and open the release in an app. Podcast Index may label the new feed a "lookalike" of the old one, because it counts the feed it saw first as the original. That is a label, not a merge, and it does not hide your feed.

**Staying in both places (new GUIDs):** the same steps, with New then Use Template in step 1, no step 2 and no step 7. The page says:
- This is a new release to apps and to Podcast Index. Plays, boosts, comments and playlist links of the old one stay with the old one.
- Apps may show the release twice.
- MSP does not recommend it. It is the artist's choice.

**Not solved (said on the page, in plain words):** moving does not give you the old plays and boosts of the old host, and Podcast Index can take time to drop the old row.

## Where is your audio? (added 2026-12-06)

### Anti-goal: no free hosting that MSP offers (Chad, 2026-12-06)

MSP must not offer or point to free, anonymous upload. Chad has seen AI and spam uploads on Wavlake, and "Music Side Project" is a name with years of history that he took over from someone else: he wants to keep it for genuine, real artists. A cost or a setup step keeps spam out. So the hosting list names only places that the artist sets up and owns: their own site, a paid plan, or a free account that they create themselves. It does not name a public free Blossom server. Chad likes nostr.build because its web page works like a cloud drive, and it is a paid plan. Primal's free Blossom server works, but it is hard to see your files there.

Note: "Host on MSP" already hosts feed files (XML only, not audio). It is an existing feature and this guide leaves it as it is, as the fallback. Chad (2026-12-06): the spam risk is small, because the artist hosts the MP3s and art elsewhere and MSP hosts only the XML file to make it easier; free audio hosting would be the concern. He still prefers that the artist hosts the feed file too.


Chad: MSP does not host artists' songs, so the artist needs a host before they start (Chad, 2026-12-06). The page asks: "Is your audio already hosted somewhere?"

- **Yes:** use it. If the artist has a website, host everything there. The page lists three checks for an audio address: a direct `https` address of the file, a stable address (no new address on each upload, no redirect to an expiring link), and seeking support.
- **No or not sure:** a list of choices, best first: own website or web host; a storage bucket (Cloudflare R2, Backblaze B2); GitHub; Internet Archive; a site builder with a file area; **a Blossom media server last, called a last resort** (Chad: he prefers that the artist host the feed file too). Each line gives the limits found, dated December 2026, and sends the artist to the provider's page.
- **The feed file:** the best place is the artist's own host next to the audio (Save, Download XML, upload, then Submit to PodcastIndex). "Host on MSP" is the fallback for an artist with no place for it. Steps on the page use these MSP labels.

Facts behind the list (read 2026-12-06; they change, so the page dates them):

- GitHub: blocks files over 100 MiB; a Pages site is 1 GB at most, soft limit 100 GB of bandwidth a month; Pages "is not intended for or allowed to be used as a free web-hosting service to run your online business" (docs.github.com Pages limits, About large files).
- Cloudflare R2: 10 GB-month free, egress free; r2.dev is "for non-production use cases", a custom domain is for production (developers.cloudflare.com R2 pricing and public buckets).
- Backblaze B2: its pricing page says the first 10 GB is free and egress through partner CDNs such as Cloudflare is free; one other source disagrees about the free 10 GB (backblaze.com pricing).
- Internet Archive: files at `archive.org/download/<identifier>/<file>`; links to the redirected server address break (help.archive.org). No rule about linking from a feed found.
- Blossom: limits and file types differ per server (BUD-02 and server docs). nostr.build sells plans with audio and a Blossom server (nostr.build/features); prices not read.
- Cloudflare Pages: 25 MiB per file, too small for most songs (developers.cloudflare.com Pages limits). Not on the page.
- Not researched, so not recommended on the page: cloud-drive share links, Netlify, Vercel, Bunny.

## Approaches

| | A: page in the app | B: static page | C: guided tool |
|---|---|---|---|
| What | A React page, like `/charts` (`App.tsx` pathname, `vercel.json` rewrite) | `public/move/index.html`, one file with inline CSS and script | Wizard that imports, clears the old parts, copies audio |
| Cost | Edits `App.tsx`, which the Desktop fork changed. Needs a port or stays web-only. | None to existing code. Kept apart from the app, as Chad wants. | A feature: audio copy, bulk clear, proof of ownership |
| Risk | Touches the app bundle and its tests | Looks different from the app unless styled by hand | The three gaps from the research |
| Fit | Medium | Best for "separate, not live, cut confusion" | Phase 2 |

**Chosen: B.** (My call, because Chad talked about the result, not the build. Chad can change it.) Phase 2 (C) is a later decision, and it needs the proof of ownership first.

## Constraints and my calls

- Not live: the work stays on a branch with a draft PR that carries the label `hold` (rule 14). Merging to `master` deploys it on musicsideproject.com even without a link. Chad releases it.
- Static page rules: inline CSS and script, no hashed assets (`vercel.json` caches `/assets/` as immutable and says not to extend it to `public/`), `<meta name="robots" content="noindex">`, no link from the menu, light and dark themes, phone layout checked with CDP device emulation (`mobile: true`), touch targets of at least 24 by 24 px.
- Check on a preview that `/move` and `/move/` both load. The existing rewrites cover only `/admin`, `/auth/verify` and `/charts`.
- The page sends no request. It stores nothing.
- The page does not change when MSP's own behaviour changes: the steps name MSP buttons, so a step list in the PR must be checked against the UI before go live.
- Wording follows MSP style. All text for the artist is plain and short (the user reads on a phone).

## Not solved (for later)

- **Proof that the importer is the artist.** MSP cannot prove it, and that is accepted (Chad, 2026-12-06: cloned feeds are a common problem that Podcast Index already has, and there is no real proof of ownership). `POST /api/hosted` refuses only a GUID that is already on MSP; the first to host a GUID owns it on MSP. The page does not claim to prevent it. Podcast Index runs a lookalike detector (a daily export, https://public.podcastindex.org/lookalike_feeds_backlog.html; PI Robot tools `copycat_feeds` and `copycat_hosts`). It labels pairs `copy`, `host_migration`, `same_owner_mirror`, `duplicate_listing` or `unclear`, and it takes the feed created first in the index as the original (PI Robot output, 2026-12-06). Its labels are likely classifications, not decisions. A phase 2 tool could add `podcast:txt purpose="verify"` (namespace `docs/tags/txt.md`), but that is a later choice.
- **Podcast Index merge.** Waits for the reply from `info@podcastindex.org`. If PI merges on request, add one line to step 8.
- **Can the artist delete the release on the old host?** Not checked for any host. Step 7 says "or ask them" for this reason.
- **Music Index Studio.** Chad waits to see what it becomes. This page is small and can be dropped.

## Left to the builder

- The exact page layout and styling, in the style of the app.
- Whether the phone view uses accordions or one long page.
- Small wording, within the rules above.

## Sources

- podcast-namespace `docs/tags/guid.md`, `remote-item.md`, `publisher.md` (github.com/Podcastindex-org/podcast-namespace)
- Podcast Index API: `docs/pi_api.yaml` in github.com/Podcastindex-org/docs-api
- `docs/claude/hosting-and-indexing.md`, `docs/superpowers/specs/2026-10-18-publisher-album-control-design.md`, `api/hosted/index.ts`, `src/utils/xmlParser.ts` (this repo)
