# First release setup (`/start`): design

**Date:** 2026-12-21
**Status:** Approved by Chad on 2026-12-21. The plan is `docs/superpowers/plans/2026-12-21-first-release-setup.md`; it is the plan of the first build, for one song. The album and the welcome screen came later the same day, after Chad saw the pages.

## Why

The editor shows a new artist every field at once: about 35 of them for one album with one track. That suited people who already knew MSP. A new artist needs to hear first what they must have ready, and then to answer a few questions at a time.

The June build of a setup wizard (#71) showed one topic per page, but it needed a sign-in, hosted only on MSP, and reused the editor's full sections, so it had about as many fields as the editor. It is too old to merge. Its ideas are reused, not its code.

## Goals

- A new artist gets from "I have my MP3s and a cover online" to a correct song or album feed and a linked publisher feed, on six short pages.
- No sign-in, and nothing stored on MSP.
- Each page asks only for what the feed needs. MSP fills in the rest.
- A later release can join the same publisher feed without the artist remembering anything but its address.

## Decisions (Chad, 2026-12-21)

- The setup is for the first release only: one song, or an album (first one song only; changed after Chad saw page 1).
- A song of an album can have its own cover and its own payment shares. Without them it uses those of the album.
- A welcome screen says what MSP is, before page 1. The artist does the work, and MSP is the guide.
- An artist whose files are not online yet is shown places to put them and comes back later. MSP uploads nothing.
- The artist always gets a publisher feed, because it helps a new artist.
- The artist hosts the publisher feed. Whoever hosts their own song feed hosts their publisher feed too: the two files stay together.

## Not in this design

- Video, credits, lyrics, several images, publisher roles. The editor has them.
- MSP hosting. It stays in the editor.
- Uploading audio, art or feeds to a host.
- Any change to the editor's own screens.

## What would make it a failure

- An artist meets a word they cannot know (GUID, publisher, V4V, enclosure) before they can go on.
- The editor's saved draft is overwritten without a question.
- A song is announced while the publisher feed is missing or old.

## Approaches

1. **A separate page, `/start`, with its own simple fields (proposed).** It uses the editor's feed code, not its screens. Hidden at first: only people with the link see it. The editor does not change. Cost: a few new field components.
2. **A button in the welcome window and under New, from the first day.** New artists find it at once, but they also meet the first version before a real artist has tried it, and it changes editor code, which the Desktop App has forked.
3. **A "simple mode" of the editor that hides fields.** One screen to maintain, but it is still one long form, and it touches most of the forked editor files.

Approach 1 was recommended in the conversation and Chad did not object; he has not picked it in words. A button in the welcome window is a small second step once the page is good.

## The pages

A welcome screen comes first, for an artist with no answers yet: what MSP is, the three things the artist does, no account needed. It has no page number. Then one topic per page, Back and Next, "Step 2 of 6". Next says what is missing instead of staying grey. The draft is kept in this browser. Laid out for a computer screen, and readable on a phone.

1. **What you need.** Says that the artist does the work and MSP is the guide. Five Value 4 Value music apps, then what must be online already: the MP3s and a square cover (JPG or PNG, 1400 to 3000 pixels). "Not online yet?" opens two places: your own website, or storage you own: Cloudflare R2, with a link to a short guide on MSP (`/start/r2`), and DigitalOcean Spaces and Backblaze B2 by name only. It says that the RSS feed, the two files from the last pages, goes in the same place. (Chad, 2026-12-21, after he saw the page: no site builder by name, no paid media plan, no GitHub guide.)
2. **Artist info.** Artist name (required). Optional: a few words about you, a photo address, your website.
3. **Your music.** First: one song, or an album. A song: title, MP3 address, cover address, a few sentences (all required). "Explicit words?" is off. MSP plays the MP3 and shows the cover as soon as the address is typed. It reads length and size, and asks for the length only when it cannot read it. An album: its title, cover and sentences, then song by song the title, the MP3, the explicit words, and a cover of its own if the artist wants one. Songs can move up and down. A row that is still empty does not count, and one MP3 cannot be two songs. A change of the choice keeps the answers.
4. **Support.** Two equal choices, both optional: a support link (Patreon, PayPal, a shop) and a Lightning address. With a Lightning address, "Share with other people" adds a name, an address and a percent. The page shows the result, with the 1% each for MSP 2.0 and Podcast Index named before the artist goes on. On an album, a song can get its own shares here and not on page 3, because the Lightning address is on this page. They start as a copy of the list of the album.
5. **Check and download.** Cover, player, all answers with an Edit link each, also the Lightning address of each person who gets a share. One question: "Which folder will these two files be in?", or "I only get the address after the upload". Then two downloads: the song feed and the publisher feed, which the page calls "your artist page".
6. **Put them online.** The artist uploads both files. The page has the two addresses, filled in when the folder is known. "Check my files" reads both. "Tell the music apps" works only when both checks pass. The end page gives the two addresses to keep, says that the artist page is needed for the next release, and offers "Open in the editor".

## The feeds

- A pure function turns the draft into an `Album`, with one track for each song, and a `PublisherFeed`, using the existing factories, `linkPublisher()`, the support-split helpers in `types/feed.ts`, and the two generators. It adds no feed rule of its own. `getSaveBlockers()` and `getShouldFixIssues()` decide what is missing, so the setup cannot make a feed that the editor would refuse.
- The title of a single is also the feed title. An album has one feed, with its songs numbered in order. A song's own cover and shares use the editor's track fields (`trackArtUrl`, `overrideValue` with `value`). The feed is explicit when one song is. Publisher title and author are the artist name. An empty artist text becomes "Music by <artist>", and an empty photo becomes the cover.
- Language comes from the browser when the editor's list has it, else English. It is shown on page 5.
- All GUIDs and the publish date are made once, when the draft starts, and kept in it. A second download never makes a second song. A change dates the files again only when it changes what is in them, so an answer that is not in the files does not ask for a new upload.
- **Links.** Each feed names the other by GUID. When the folder is known, the links carry the address too. When it is not (a site builder that gives an address after the upload, or a new one each time), they carry the GUID only, which the namespace allows.
- File names: that of the song or album from `feedFileName()`, and `artist-page.xml`. If the two would be equal, the first gets `-music`.

## Checking and announcing

- "Check my files" reads each file through `/api/proxy-feed`, which answers with the file or with a code for each failure. It compares the GUID in each file with the draft, so a wrong or old file is named. A newer file with the right GUID is fine: it comes from the editor.
- "Tell the music apps" calls `/api/pubnotify` for both feeds, each with its medium. Nothing is sent before that press. A guard refusal is shown in plain words, with the same "Submit anyway" latch as the editor.

## Coming back: "Add a release" (second PR)

Only the publisher feed changes when an artist makes a new release. The older songs already point to it by GUID and stay as they are. The feed is public, so it is also the memory.

1. The artist gives the address of the artist page, or of any song that points to it, or finds it by name in Podcast Index.
2. MSP reads it with the editor's parser, keeps everything in it, and fills pages 2 and 4.
3. The artist enters the new song or album, on the same page 3.
4. MSP adds one row, links both, and gives two files: the new song or album feed, and the artist page under its present file name, to upload over the old one.
5. The check of page 6 also requires that the online artist page lists the new release. So a forgotten upload is caught before anything is announced.

If the artist's host gives the replaced file a new address, page 6 takes the new address and announces that one.

## Code notes

- `App.tsx` gets one route branch, as `/charts` has, and `vercel.json` a rewrite and a `noindex` header; the R2 guide gets the same. `App.tsx` is forked in the Desktop App; the page is web only.
- The draft has its own storage key. "Open in the editor" writes the editor's album and publisher drafts, and asks first when the editor holds unsaved work.
- `buildFeed.ts` in the parked #251 has the same purpose. It is not copied. Both call the same shared modules; whichever lands second should use the first one's function where the fields agree.
- While hidden, the page is `noindex` and is not in `llms.txt`. The PR that shows it adds both.

## Tests

- Unit: the build function (links with and without addresses, splits, GUIDs and date stable over two builds, defaults, no save blockers), and in the second PR a read-add-write of a real publisher feed that loses nothing.
- Browser, at desktop width, with a quick look at phone width: all six pages, with missing answers, an MP3 whose length cannot be read, a reload in the middle, both folder answers, a wrong file online, the editor-draft question. Every host and `/api` is faked locally: no test sends a podping or a Podcast Index submit.

## Order

1. The six pages, hidden at `/start`.
2. "Add a release".
3. A button for everyone in the welcome window, when Chad says so.
