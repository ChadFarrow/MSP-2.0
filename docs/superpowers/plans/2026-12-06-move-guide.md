# Move Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Chad's rule 10: plans run inline). Steps use checkbox (`- [ ]`) syntax.

**Goal:** A hidden static page `/move` that asks "moving or staying in both places?" and then shows the steps from the design.

**Architecture:** One file, `public/move/index.html`, with inline CSS and script. No app code changes. A node test reads the file with `?raw` and pins the rules of the design. The PR stays a held draft.

**Tech Stack:** Plain HTML/CSS/JS. Vitest (node). Chrome over CDP for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-06-move-guide-design.md`

## Global Constraints

- No host name on the page, and none in its title or meta (spec: "The page never names a host").
- Inline CSS and script only. No `/assets/` or other file reference (spec: `vercel.json` caches `/assets/` as immutable).
- `<meta name="robots" content="noindex">`. No link from the app. The page sends no request and stores nothing.
- Colours are the app's tokens (`src/App.css` `:root`), with dark as default and light under `prefers-color-scheme: light`.
- Phone width: no horizontal scroll at 390 px; touch targets at least 24 by 24 px (WCAG 2.5.8).
- Steps are in plain short words. The page must not say "no duplicates" or "will merge".

## Review Focus

- JavaScript off: both paths show (the test pins a `<noscript>` rule).
- Choosing "Staying in both places" never shows the text "keep the same GUID".
- Choosing "Moving" never says to use "Use as template", except to warn against it.
- Page is readable at 320 px.
- Keyboard: both choices work with arrow keys and Space (native radio inputs).

---

### Task 1: The page and its guard test

**Files:**
- Create: `src/utils/movePage.test.ts`
- Create: `public/move/index.html`

**Interfaces:**
- Produces: `public/move/index.html` with `input[name="path"]` radios `value="moving"` and `value="both"`, and panels `#panel-moving` and `#panel-both`, each `hidden` until chosen.

- [ ] **Step 1: Write the failing test** `src/utils/movePage.test.ts`. Import `html from '../../public/move/index.html?raw'`. Tests, with these exact assertions:
  - `has no host name`: `html` does not match `/wavlake|fountain|bandzoogle|podhome/i`.
  - `is hidden from search`: contains `<meta name="robots" content="noindex">`.
  - `needs no other file`: does not contain `src="` with a path (no `<script src`), `href="/assets`, `<link rel="stylesheet"`, or `http://` / `https://` in a `src`/`href` except `https://musicsideproject.com` links.
  - `has both choices as radios`: contains `name="path"` with `value="moving"` and `value="both"`.
  - `shows both paths without JavaScript`: contains a `<noscript>` block that sets `#panel-moving, #panel-both` to display block.
  - `keeps the GUID only on the moving path`: text inside `#panel-both` does not include "keep the same GUID" and includes "Use as template"; text inside `#panel-moving` includes "Do not use" before "Use as template".
  - `makes no promise about Podcast Index`: does not match `/no duplicates|will merge|will be merged/i`.
- [ ] **Step 2: Run** `npx vitest run src/utils/movePage.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3: Write `public/move/index.html`** with: doctype, `lang="en"`, charset and viewport metas, `<title>Move a release to MSP</title>`, the noindex meta, inline `<style>` using the design tokens, a header, the "You need" list, the fieldset with the two radios, the two panels with the numbered steps (8 moving steps, "both places" steps with the three warnings) from the design's "The page" section, a short "What this does not solve" section, and a footer link to `https://musicsideproject.com`. Inline script: on `change` of the radios, set `hidden` on the panels; do not read or write storage; no request. `<noscript><style>#panel-moving,#panel-both{display:block !important}</style></noscript>`.
- [ ] **Step 4: Run** the test again. Expected: PASS (7 tests).
- [ ] **Step 5: Commit** both files: `Add the hidden Move guide page`.

### Task 2: Browser check and PR

**Files:**
- Modify: `CLAUDE.md` (one line under "Deployment": `public/move/index.html` is a hidden static page; keep inline; merge only when Chad releases PR #206)

- [ ] **Step 1: Start Vite** `./node_modules/.bin/vite --host 127.0.0.1 --port 5150 --strictPort` (run `npm ci` first; node_modules is missing in a new worktree). Start Chrome headless with `--mute-audio`, `--disable-features=MacAppCodeSignClone` and a profile in `$TMPDIR`. Drive it over CDP at `http://127.0.0.1:5150/move/index.html`.
- [ ] **Step 2: Check at 390 px** (`Emulation.setDeviceMetricsOverride`, `mobile: true`): `scrollWidth <= clientWidth`; both radios and the footer link are at least 24 by 24 px; choosing each radio shows exactly one panel; both panels start hidden; at 320 px no overflow; in light and dark (`Emulation.setEmulatedMedia`) body text contrast is readable (screenshot, read it).
- [ ] **Step 3: Stop** Chrome (`Browser.close`), delete its profile, stop Vite, run the `ps` leftover check.
- [ ] **Step 4: Run** `npm run build`, `npm run lint`, `npm test`. Expected: all pass, lint at zero.
- [ ] **Step 5: Update `CLAUDE.md`**, commit, push the branch, and update PR #206's body with what was verified and what was not (not tested: `/move` without the trailing slash on a Vercel preview; real phones). PR stays draft with label `hold`. Do not merge.
