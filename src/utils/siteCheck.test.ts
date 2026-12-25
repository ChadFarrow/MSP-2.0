import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSite, siteAdvice } from './siteCheck';

const seen = { answers: true, builder: null, cloudflare: false };

describe('the website check of "Add your songs"', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('chooses an answer only when MSP is sure', () => {
    expect(siteAdvice({ ...seen, builder: 'Wix' })).toMatchObject({ title: 'Your website is made with Wix', answer: 'builder' });
    expect(siteAdvice({ ...seen, builder: 'Bandcamp' }).answer).toBe('builder');
    expect(siteAdvice(seen).answer).toBe('maybe');
    expect(siteAdvice({ ...seen, answers: false }).answer).toBeUndefined();
    expect(siteAdvice(null).answer).toBeUndefined();
  });

  it('warns about the temporary links of Bandzoogle only there, and says when a name is on Cloudflare', () => {
    expect(siteAdvice({ ...seen, builder: 'Bandzoogle' }).lines.join()).toContain('temporary');
    expect(siteAdvice({ ...seen, builder: 'Wix' }).lines.join()).not.toContain('temporary');
    expect(siteAdvice({ ...seen, cloudflare: true }).lines.join()).toContain('Cloudflare manages');
    expect(siteAdvice(seen).lines.join()).not.toContain('Cloudflare');
  });

  it('does not speak of the answers of the other page in the guide', () => {
    for (const one of [null, { ...seen, answers: false }, seen, { ...seen, builder: 'Wix' }]) expect(siteAdvice(one, true).lines.join()).not.toMatch(/choose|below/);
  });

  it('is null when MSP cannot look', async () => {
    const answer = vi.fn();
    vi.stubGlobal('fetch', answer);
    answer.mockResolvedValueOnce(new Response('{}', { status: 429 })).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('<html>')).mockResolvedValueOnce(new Response('{"answers":true,"builder":"Wix"}'));
    expect(await checkSite('a.example')).toBeNull();
    expect(await checkSite('a.example')).toBeNull();
    expect(await checkSite('a.example')).toBeNull();
    expect(await checkSite('a.example')).toEqual({ answers: true, builder: 'Wix', cloudflare: false });
  });
});
