import { afterEach, describe, expect, it, vi } from 'vitest';
import { askable, checkSupport, missingSupport } from './supportCheck';

const fetchIs = (answer: (url: string) => unknown) => {
  const mock = vi.fn(async (url: string) => new Response(JSON.stringify(answer(String(url)))));
  vi.stubGlobal('fetch', mock);
  return mock;
};

describe('the support check of "Add your songs"', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks only for a whole address', () => {
    expect(askable('address', ' Nora@Wallet.com ')).toBe('nora@wallet.com');
    for (const typed of ['', 'nora', 'nora@wallet', 'lightning:nora@wallet.com']) expect(askable('address', typed)).toBe('');
    expect(askable('url', ' https://patreon.com/nora ')).toBe('https://patreon.com/nora');
    for (const typed of ['', 'patreon', 'https://']) expect(askable('url', typed)).toBe('');
  });

  it('asks once, and again only after "unknown"', async () => {
    const mock = fetchIs(url => ({ found: url.includes('sure') ? 'yes' : 'maybe' }));
    expect(await checkSupport('address', 'sure@a.example')).toBe('yes');
    expect(await checkSupport('address', 'sure@a.example')).toBe('yes');
    expect(mock).toHaveBeenCalledTimes(1);
    expect(await checkSupport('address', 'b@a.example')).toBe('unknown');
    expect(await checkSupport('address', 'b@a.example')).toBe('unknown');
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it('is "unknown" when MSP cannot ask', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('{"found":"no"}', { status: 429 })));
    expect(await checkSupport('url', 'https://a.example/1')).toBe('unknown');
    expect(await checkSupport('url', 'https://a.example/2')).toBe('unknown');
  });

  it('names the field that is wrong, and is silent for empty fields', async () => {
    const mock = fetchIs(url => ({ found: url.includes('gone') ? 'no' : 'yes' }));
    expect(await missingSupport({ website: '', supportUrl: '', lightning: '' })).toBeNull();
    expect(mock).not.toHaveBeenCalled();
    expect(await missingSupport({ website: '', supportUrl: 'https://a.example/gone', lightning: 'ok@a.example' })).toBe('supportUrl');
    expect(await missingSupport({ website: '', supportUrl: 'https://a.example/ok', lightning: 'gone@a.example' })).toBe('lightningAddress');
    expect(await missingSupport({ website: '', supportUrl: 'https://a.example/ok', lightning: 'ok@a.example' })).toBeNull();
    expect(await missingSupport({ website: 'a.example/gone', supportUrl: 'https://a.example/gone', lightning: '' })).toBe('website');
  });
});
