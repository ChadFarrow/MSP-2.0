import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The app page's Content-Security-Policy (vercel.json). It matters most while
// an artist's bucket key is unlocked in the page (docs/claude/bucket-upload.md):
// script-src 'self' stops injected inline script and javascript: URLs from
// running at all. connect-src has to allow any https host (media sizes, feeds,
// Blossom, the artist's own bucket) and wss: (Nostr relays), so it is not the
// guard; script-src is.
const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

function policy(): Map<string, string[]> {
  const rule = vercel.headers.find(h => h.source === '/((?!api/).*)');
  const value = rule?.headers.find(h => h.key === 'Content-Security-Policy')?.value ?? '';
  return new Map(value.split(';').map(part => part.trim().split(/\s+/)).filter(p => p[0]).map(([name, ...sources]) => [name, sources]));
}

describe('app Content-Security-Policy', () => {
  it('runs only the app\'s own scripts', () => {
    expect(policy().get('script-src')).toEqual(["'self'"]);
    expect(policy().get('default-src')).toEqual(["'self'"]);
  });

  it('blocks plugins, base tag swaps, framing and form posts elsewhere', () => {
    const csp = policy();
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
    expect(csp.get('frame-src')).toEqual(["'none'"]);
  });

  it('connects only over https and wss, never plain http or a wildcard', () => {
    expect(policy().get('connect-src')).toEqual(["'self'", 'https:', 'wss:']);
  });

  it('is not sent on /api, whose feed responses carry their own stricter policy', () => {
    expect('/api/hosted/x.xml').not.toMatch(/^\/((?!api\/).*)$/);
    expect('/').toMatch(/^\/((?!api\/).*)$/);
  });
});
