import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepAwake } from './keepAwake';

const page = () => Object.assign(new EventTarget(), { visibilityState: 'visible' });
const tick = () => new Promise(ok => { setTimeout(ok, 0); });

describe('keepAwake', () => {
  let doc: ReturnType<typeof page>;
  let held = 0;
  const request = vi.fn(async () => {
    let on = true;
    held += 1;
    return { release: async () => { if (on) held -= 1; on = false; } };
  });
  beforeEach(() => {
    doc = page();
    held = 0;
    request.mockClear();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { wakeLock: { request } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('holds the screen only while the work runs, also when it fails', async () => {
    expect(await keepAwake(async () => { await tick(); return held; })).toBe(1);
    expect(held).toBe(0);
    await expect(keepAwake(async () => { await tick(); throw new Error('stopped'); })).rejects.toThrow('stopped');
    expect(held).toBe(0);
  });

  it('asks again when the person comes back, and not after the end', async () => {
    const show = (state: string) => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); };
    await keepAwake(async () => {
      await tick();
      show('hidden');
      expect(request).toHaveBeenCalledTimes(1);
      show('visible');
      await tick();
      expect(request).toHaveBeenCalledTimes(2);
    });
    show('visible');
    expect(request).toHaveBeenCalledTimes(2);
    expect(held).toBe(0);
  });

  it('lets go of an answer that comes after the end', async () => {
    await keepAwake(async () => 1);
    await tick();
    expect(held).toBe(0);
  });

  it.each([['does not have it', {}], ['says no', { wakeLock: { request: async () => { throw new Error('NotAllowedError'); } } }]])('goes on when the browser %s', async (_name, browser) => {
    vi.stubGlobal('navigator', browser);
    expect(await keepAwake(async () => 'sent')).toBe('sent');
  });
});
