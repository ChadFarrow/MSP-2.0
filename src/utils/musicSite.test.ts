import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAddPage, plainAddress } from './musicSite';

afterEach(() => vi.unstubAllGlobals());

const open = (hostname: string, pathname: string, search = '', hash = '') => {
  const replaceState = vi.fn();
  vi.stubGlobal('window', { location: { hostname, pathname, search, hash }, history: { replaceState } });
  plainAddress();
  return replaceState;
};

describe('the plain address of hostmyownmusic.com', () => {
  it('shows "Add your songs" at / there, and the editor at / everywhere else', () => {
    expect(isAddPage({ hostname: 'hostmyownmusic.com', pathname: '/' })).toBe(true);
    expect(isAddPage({ hostname: 'hostmyownmusic.com', pathname: '/start/r2' })).toBe(false);
    for (const hostname of ['musicsideproject.com', 'www.musicsideproject.com', 'music.hostmyownmusic.com', 'localhost']) {
      expect(isAddPage({ hostname, pathname: '/' })).toBe(false);
      expect(isAddPage({ hostname, pathname: '/add' })).toBe(true);
    }
  });

  it('takes /add out of the address and keeps the answer of the sign-in and the page', () => {
    expect(open('hostmyownmusic.com', '/add', '?code=c&state=s', '#place')).toHaveBeenCalledWith(null, '', '/?code=c&state=s#place');
    expect(open('hostmyownmusic.com', '/', '', '#music')).not.toHaveBeenCalled();
    expect(open('musicsideproject.com', '/add')).not.toHaveBeenCalled();
  });
});
