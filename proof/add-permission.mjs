// Gives the sign-in client the permission that the dashboard does not offer (Workers Scripts Write).
// Run it in a Terminal window: node proof/add-permission.mjs <client id> <account id>
// It asks for an API token with OAuth Client Write. The token is not shown, not written down and sent only to Cloudflare.
import { createInterface } from 'node:readline/promises';
import { api, SCOPES } from './cloudflare.mjs';

const [, , clientId, accountId] = process.argv;
if (![clientId, accountId].every(id => /^[0-9a-f]{32}$/.test(id ?? ''))) { console.error('Give the client ID and the account ID.'); process.exit(1); }
if (!process.stdin.isTTY) { console.error('Run this in a Terminal window.'); process.exit(1); }

function hidden(question) {
  process.stdin.setRawMode(true); // before the question, so that a fast paste is hidden too
  process.stdout.write(question);
  process.stdin.setEncoding('utf8');
  return new Promise(resolve => {
    let text = '';
    const read = part => {
      for (const key of part.replaceAll(/\x1b\[20[01]~/g, '')) {
        if (key === '\x03') { process.stdin.setRawMode(false); console.log('\nStopped. Nothing was changed.'); process.exit(1); }
        if (key === '\r' || key === '\n') { process.stdin.off('data', read); process.stdin.setRawMode(false); process.stdin.pause(); console.log(''); return resolve(text.trim()); }
        text = key === '\x7f' ? text.slice(0, -1) : text + key;
      }
    };
    process.stdin.on('data', read);
    process.stdin.resume();
  });
}

console.log(`This changes one thing: the sign-in client ${clientId.slice(0, 6)}... may then ask for these permissions:\n  ${SCOPES.join('\n  ')}\n`);
/** Says what kind of text was pasted, and never shows a part of it but a known start. */
function kind(text) {
  const start = /^(cf[a-z]{1,6}_)/.exec(text)?.[1];
  return `${text.length} characters, ${start ? `it starts with ${start}` : 'no Cloudflare start'}, spaces: ${/\s/.test(text) ? 'yes' : 'no'}, other signs: ${/[^\w\s-]/.test(text) ? 'yes' : 'no'}`;
}
const pasted = await hidden('Paste the API token, and press Return (it stays hidden): ');
if (!pasted) { console.log('Nothing was pasted. Nothing was changed.'); process.exit(1); }
const token = /cf(?:ut|at)_[A-Za-z0-9]{40,}/.exec(pasted)?.[0] ?? (/^[\w-]{40}$/.test(pasted) ? pasted : undefined);
if (!token) {
  console.log(`That is not an API token (${kind(pasted)}). An API token starts with cfut_ or cfat_. Nothing was changed.`);
  process.exit(1);
}
const ask = createInterface({ input: process.stdin, output: process.stdout });
const yes = await ask.question(`Got a token (${kind(token)}). Change the client now? (y/n) `);
ask.close();
if (yes.trim().toLowerCase() !== 'y') { console.log('Nothing was changed.'); process.exit(1); }
try {
  const client = await api(token)('PATCH', `/accounts/${accountId}/oauth_clients/${clientId}`, { scopes: SCOPES, optional_scopes: [] });
  const missing = SCOPES.filter(scope => !client.scopes?.includes(scope));
  if (missing.length) throw new Error(`Cloudflare left out: ${missing.join(', ')}`);
  console.log('Done. The client has all three permissions. You can delete the API token in Cloudflare now.');
} catch (error) {
  console.log(`It did not work: ${error.message}\nThe token: ${kind(token)}`);
  process.exit(1);
}
