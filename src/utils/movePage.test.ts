/**
 * Guard for the hidden Move guide, public/move/index.html (design:
 * docs/superpowers/specs/2026-12-06-move-guide-design.md). The page is a static file,
 * so these tests read its text and pin the rules of the design: no host name, hidden
 * from search, no other file, both choices work without JavaScript, and the GUID advice
 * is right on each path.
 */
import { describe, expect, it } from 'vitest';
import html from '../../public/move/index.html?raw';

function panelText(id: string): string {
  const start = html.indexOf(`id="${id}"`);
  expect(start, `panel ${id} exists`).toBeGreaterThan(-1);
  const next = html.indexOf('</section>', start);
  return html
    .slice(start, next)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}

describe('Move guide page', () => {
  it('has no host name', () => {
    expect(html).not.toMatch(/wavlake|fountain|bandzoogle|podhome/i);
  });

  it('is hidden from search', () => {
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('needs no other file', () => {
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+rel=["']stylesheet["']/i);
    expect(html).not.toContain('/assets/');
    const urls = [...html.matchAll(/(?:src|href)=["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]);
    for (const url of urls) expect(url).toMatch(/^https:\/\/musicsideproject\.com/);
  });

  it('has both choices as radios', () => {
    expect(html).toMatch(/<input[^>]*name="path"[^>]*value="moving"/);
    expect(html).toMatch(/<input[^>]*name="path"[^>]*value="both"/);
  });

  it('shows both paths without JavaScript', () => {
    const noscript = html.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1] ?? '';
    expect(noscript).toContain('#panel-moving');
    expect(noscript).toContain('#panel-both');
    expect(noscript).toContain('#panel-hosted-yes');
    expect(noscript).toContain('#panel-hosted-no');
    expect(noscript).toMatch(/display:\s*block/);
  });

  it('keeps the GUID only on the moving path', () => {
    const both = panelText('panel-both');
    expect(both).not.toMatch(/keep the same GUID/i);
    expect(both).toContain('Use Template');
    const moving = panelText('panel-moving');
    expect(moving.indexOf('Do not use')).toBeGreaterThan(-1);
    expect(moving.indexOf('Do not use')).toBeLessThan(moving.indexOf('Use Template'));
  });

  it('makes no promise about Podcast Index', () => {
    expect(html).not.toMatch(/no duplicates|will merge|will be merged/i);
  });

  it('asks if the audio is already hosted', () => {
    expect(html).toMatch(/<input[^>]*name="hosted"[^>]*value="yes"/);
    expect(html).toMatch(/<input[^>]*name="hosted"[^>]*value="no"/);
    expect(html).toMatch(/id="panel-hosted-yes"[^>]*hidden/);
    expect(html).toMatch(/id="panel-hosted-no"[^>]*hidden/);
  });

  it('puts Blossom last and calls it a last resort', () => {
    const text = panelText('panel-hosted-no');
    const blossom = text.indexOf('Blossom media server');
    expect(blossom).toBeGreaterThan(-1);
    for (const other of ['own website', 'storage bucket', 'GitHub', 'Internet Archive', 'site builder']) {
      expect(text.indexOf(other), other).toBeGreaterThan(-1);
      expect(text.indexOf(other), other).toBeLessThan(blossom);
    }
    expect(text).toContain('Last resort');
  });

  it('dates the hosting facts and sends the artist to the provider page', () => {
    const text = panelText('panel-hosted-no');
    expect(text).toContain('December 2026');
    expect(text).toMatch(/Check the provider/);
  });

  it('prefers a feed file on the artist host, with MSP hosting as the fallback', () => {
    for (const id of ['panel-moving', 'panel-both']) {
      const text = panelText(id);
      expect(text, id).toContain('Download XML');
      expect(text, id).toContain('Host on MSP');
    }
    expect(panelText('panel-hosted-yes') + panelText('panel-hosted-no') + html).toMatch(/put the feed file on that same host/i);
  });

  it('says that a Blossom media host cannot hold the feed file', () => {
    expect(panelText('panel-hosted-no')).toMatch(/does not take an XML file/);
  });
});
