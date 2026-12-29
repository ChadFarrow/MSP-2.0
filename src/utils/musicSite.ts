// hostmyownmusic.com is "Add your songs" and nothing else, so the page stands at its plain address there
// (Chad, 2026-12-28). On every other address of MSP, "/" is the editor and the page is /add.
const HOST = 'hostmyownmusic.com';

export const isAddPage = ({ hostname, pathname }: { hostname: string; pathname: string }): boolean =>
  pathname === '/add' || (hostname === HOST && pathname === '/');

/** Takes /add out of the address on that site: the sign-in at Cloudflare comes back there, and older links have it. What follows it stays. */
export function plainAddress(): void {
  const { hostname, pathname, search, hash } = window.location;
  if (hostname === HOST && pathname === '/add') window.history.replaceState(null, '', `/${search}${hash}`);
}
