# Proof: Connect Cloudflare

Workshop only. Shows on one computer that MSP can set up an artist's own storage after a Cloudflare sign-in.

- `node proof/proof.mjs <public client ID> <account ID>`, then open http://localhost:5180. Use a test account: it stops at
  every other account, at one with a Worker, and at more than one. It leaves other buckets alone. It announces nothing. "Delete everything" removes what it made.
- `fake.mjs` is a stand-in for Cloudflare for tests (`npm ci` here first; `CASE=empty|busy|nor2|two|noscript`), with
  `CF_DASH=http://127.0.0.1:5181 CF_API=http://127.0.0.1:5181/v4 PROOF_SITE=http://127.0.0.1:5182` for `proof.mjs`.
- The client: private, Authorization Code, token authentication `none` (PKCE), redirect `http://localhost:5180/callback`.
- The dashboard offers only "Workers Editor", which cannot upload a program (403, tested 2026-12-24). `add-permission.mjs` gives the
  client Workers Scripts Write through the API; it asks for an API token with OAuth Client Write, hidden, and keeps it nowhere.
