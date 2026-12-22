# Proof: Connect Cloudflare

Workshop only. Shows on one computer that MSP can set up an artist's own storage after a Cloudflare sign-in.

- `node proof/proof.mjs <public client ID>`, then open http://localhost:5180. Use an EMPTY Cloudflare account: it stops at
  an account with any Worker or bucket, or at more than one account. It announces nothing. "Delete everything" removes what it made.
- `fake.mjs` is a stand-in for Cloudflare for tests (`npm ci` here first; `CASE=empty|busy|nor2|two`), with
  `CF_DASH=http://127.0.0.1:5181 CF_API=http://127.0.0.1:5181/v4 PROOF_SITE=http://127.0.0.1:5182` for `proof.mjs`.
- The client: private, Authorization Code, token authentication `none` (PKCE), redirect `http://localhost:5180/callback`.
