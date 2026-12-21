# First release setup (`/start`) Implementation Plan

> **For agentic workers:** run inline with superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** six short pages at the hidden address `/start` that turn one MP3 and one cover into a song feed and a linked publisher feed, checked online before anything is announced.

**Architecture:** a pure module turns a stored draft into an `Album` and a `PublisherFeed` with the editor's own factories, link and split rules, and generators. A second module checks the uploaded files and announces them, with its network calls passed in. The page is a thin React layer over both, outside `FeedProvider`, so the editor's store never runs there.

**Tech Stack:** React 19, TypeScript, Vite, Vitest (node). No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-first-release-setup-design.md`

## Global Constraints

- One song. No sign-in. Nothing is stored on MSP; no hosting call.
- Nothing is sent to Podcast Index or podping before "Tell the music apps" is pressed.
- The words GUID, publisher, V4V, enclosure and RSS do not appear on pages 1 to 5. The second file is "your artist page".
- Support: MSP 2.0 1% and Podcast Index 1%, only when the artist has a Lightning address, and named on the page.
- The artist's share is 100 minus everyone else, and at least 1%.
- `/api` calls go through `apiFetch()`. No free anonymous upload is listed.
- `noindex` while hidden; `llms.txt` is not changed.

## Review Focus

- The song title is changed after the files were downloaded and uploaded: the old file online must be named as old, not accepted (Task 2).
- The two addresses are swapped on page 6: said in those words (Task 2).
- The artist removes their Lightning address but leaves people in the list: a problem on page 4, never a silent loss of those people (Task 1).
- The MP3 address changes while the length of the first one is still being read: the late answer must not land on the new file (Task 3, browser).
- The stored draft is damaged or from another version: a new draft, not a crash (Task 1).

---

### Task 1: The draft and the two feeds

**Files:** Create `src/utils/startFeeds.ts`, test `src/utils/startFeeds.test.ts`. Modify `src/utils/storage.ts` (`START_DRAFT: 'msp2-start-draft'`, `startDraftStorage`).

**Interfaces — produces:**

```ts
type StartStep = 'need' | 'you' | 'song' | 'support' | 'check' | 'online';
const START_STEPS: StartStep[];
interface Sharer { id: string; name: string; address: string; percent: string }
interface StartDraft {
  version: 1; step: StartStep;
  songFeedGuid: string; artistFeedGuid: string; trackGuid: string; publishedAt: string; // RFC 822
  changedAt: string; // RFC 822, whole seconds: the lastBuildDate of both files
  artistName; artistText; photoUrl; website;                       // strings
  songTitle; mp3Url; coverUrl; songText; duration; fileSize;       // strings
  fileSizeGuess: boolean; explicit: boolean; language: string;
  supportUrl; supportText; lightningAddress;                       // strings
  sharers: Sharer[];
  place: '' | 'folder' | 'later'; folderUrl: string;
  songFeedUrl: string; artistFeedUrl: string;                      // typed on page 6 when place is 'later'
  told: { song: boolean; artist: boolean };
}
createStartDraft(language?: string, now?: Date): StartDraft
readStartDraft(stored: unknown): StartDraft | null
editDraft(draft, change: Partial<StartDraft>, now?: Date): StartDraft
stepProblems(draft, step): { field: string; message: string }[]
furthestStep(draft): StartStep
artistShare(draft): number
startFileNames(draft): { song: string; artist: string }
startFeedUrls(draft): { song: string; artist: string }
buildStartFeeds(draft): { album: Album; publisher: PublisherFeed; songXml: string; artistXml: string }
```

- [ ] Tests first. They assert:
  - both feeds pass `getSaveBlockers(…, 'publish')` with no issue for a complete draft, with and without a Lightning address;
  - `place: 'folder'`, folder `https://band.example/music` gives `https://band.example/music/low_tide.xml` and `…/artist-page.xml`, in both links and as the publisher's self link; `place: 'later'` writes both links with `feedGuid` and no `feedUrl`;
  - a song titled "Artist-page" gets `artist-page-song.xml`;
  - splits for one sharer at 20: artist 78, sharer 20, MSP 2.0 1, Podcast Index 1; the publisher feed pays artist 98, 1, 1; no address gives no `<podcast:value>`;
  - two builds of one draft give equal XML; `editDraft` of a feed field moves `changedAt` by at least one second and clears `told`, and an edit of `step`, `songFeedUrl` or `artistFeedUrl` does neither;
  - defaults: empty artist text gives "Music by The Paper Lanterns", empty photo gives the cover;
  - `stepProblems`: each required field, a URL with a space, one without http(s), a folder ending in `.xml`, a sharer with no name, a bad address, a percent of 0, 1.5 or a sum over 97, a sharer equal to the artist's address, a doubled one, a support address, sharers with no artist address;
  - `readStartDraft`: null for `null`, `'x'`, `{version: 2}`, a missing GUID; a wrong-typed field reads as its default; a damaged sharer is dropped.
- [ ] Run `npx vitest run src/utils/startFeeds.test.ts`: fails, no module.
- [ ] Implement. Reuse `linkPublisher`, `createSupportRecipients`, `feedFileName`, `getAudioMimeType`, `isLightningAddress`, `getFeedUrlError`, the factories and generators.
- [ ] Run again: passes. Commit.

### Task 2: Check the files online, and tell the apps

**Files:** Create `src/utils/startFeedCheck.ts`, test `src/utils/startFeedCheck.test.ts`.

**Interfaces — consumes** `StartDraft`, `startFeedUrls`. **Produces:**

```ts
type FileCheck = { state: 'ok' } | { state: 'wrong'; message: string } | { state: 'unread'; message: string };
readFileCheck(xml: string, which: 'song' | 'artist', draft: StartDraft): FileCheck   // pure
checkFile(url, which, draft, deps?: { verify; fetchXml }): Promise<FileCheck>
tellApps(url, which, draft, force: boolean, send?: typeof apiFetch): Promise<{ state: 'told' } | { state: 'refused' | 'failed'; message: string }>
```

`wrong` blocks "Tell the music apps". `unread` offers "Tell the music apps anyway" (`force=1`).

- [ ] Tests first: right file is ok; the other file is "swapped"; another feed's GUID is wrong; the same GUID with another `lastBuildDate` is old; a web page is wrong; a 404 from `verify` is unread and `fetchXml` is not called; a throw of `fetchXml` is unread; `tellApps` sends `url`, `guid`, `medium` (`music` / `publisher`), and `force` only when true; a guard refusal is `refused`; a 429 and a network error are `failed`.
- [ ] Run: fails. Implement. Run: passes. Commit.

### Task 3: The pages

**Files:** Create `src/pages/StartPage.tsx` (shell: step in the URL hash, progress, Back and Next, draft saving), `src/pages/start/fields.tsx` (`TextField`, `AddressField`), `src/pages/start/steps.tsx` (pages 1 to 4), `src/pages/start/finish.tsx` (pages 5 and 6), `src/pages/start.css`. Modify `src/App.tsx` (route branch, `ThemeProvider` only), `vercel.json` (rewrite `/start` to `/`).

- [ ] The step stands in the hash (`/start#song`), so the browser's Back goes one page back. A hash past `furthestStep()` goes to that page.
- [ ] Next with problems shows them at their fields and focuses the first one. A page change moves focus to its heading.
- [ ] MP3 and cover lookups write only when the draft still holds the URL they were started for.
- [ ] "Open in the editor" asks first when the editor holds an album or publisher draft with content, saves both drafts with their file names, clears pending hosted credentials, marks the welcome window seen, and opens `/`.
- [ ] `npx tsc -b`, `npm run lint`: clean. Commit.

### Task 4: Browser test, docs, PR

- [ ] With `local-only.sh` and local fakes for the song, the cover, the folder and `/api`: all six pages; empty Next on each; an MP3 whose length cannot be read; the late answer; a reload in the middle; browser Back; both answers for the folder; a 404, a swapped, an old and a right file; the press sends exactly two requests; a refusal; "Open in the editor" with and without a draft there; then the editor's Feed check shows nothing under "Must fix". Desktop width, a quick look at 390 px, light theme.
- [ ] `CLAUDE.md`: one line under Architecture for `/start` and its two modules.
- [ ] `bash checks.sh`, draft PR, review gate.
