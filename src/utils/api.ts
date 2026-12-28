/** Preview branch only: Chad's own test storage. Its music goes to the apps for real, for one test (Chad, 2026-12-28). */
export const isRealTest = (url: string): boolean => url.startsWith('https://music.hostmyownmusic.com/music/');

/**
 * fetch() for MSP's own /api. The web app has its API on the same origin, so
 * this is fetch. The Desktop App has no same-origin /api and keeps its own copy
 * of this file, which sends the request to the MSP server instead. A new /api
 * call that goes through here works there with no port of the caller.
 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  // Preview branch only: these two are not in this deployment, so the main site answers. A send goes out for the one test address only.
  const { pathname, searchParams } = new URL(path, 'https://preview.invalid');
  if (pathname === '/api/pubnotify' && !isRealTest(searchParams.get('url') ?? '')) throw new Error('The preview tells nobody.');
  return fetch(pathname === '/api/pubnotify' || pathname === '/api/pisearch' ? `https://musicsideproject.com${path}` : path, init);
}
