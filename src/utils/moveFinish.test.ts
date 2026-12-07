import { describe, expect, it } from 'vitest';
import { checkNewFeedXml, moveOldHostMessage } from './moveFinish';

const feed = (guid: string | null, medium = 'music') => `<?xml version="1.0"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>Album</title>
    ${guid === null ? '' : `<podcast:guid>${guid}</podcast:guid>`}
    <podcast:medium>${medium}</podcast:medium>
  </channel>
</rss>`;
const GUID = '67711885-4a77-514e-ae6d-6ef3afaad41d';

describe('checkNewFeedXml: is the new address a feed, and is it the same feed', () => {
  it('passes a feed with the same GUID', () => {
    expect(checkNewFeedXml(feed(GUID), GUID)).toMatchObject({ isFeed: true, guid: GUID, guidMatches: true });
  });
  it('ignores case and spaces around the GUID', () => {
    expect(checkNewFeedXml(feed(`  ${GUID.toUpperCase()} `), GUID).guidMatches).toBe(true);
  });
  it('fails a feed with another GUID, and says which one it found', () => {
    const r = checkNewFeedXml(feed('11111111-2222-3333-4444-555555555555'), GUID);
    expect(r.isFeed).toBe(true);
    expect(r.guidMatches).toBe(false);
    expect(r.guid).toBe('11111111-2222-3333-4444-555555555555');
  });
  it('fails a feed with no GUID at all', () => {
    expect(checkNewFeedXml(feed(null), GUID)).toMatchObject({ isFeed: true, guid: '', guidMatches: false });
  });
  it('says it is not a feed for a web page or empty text', () => {
    expect(checkNewFeedXml('<html><body>Not found</body></html>', GUID)).toMatchObject({ isFeed: false, guidMatches: false });
    expect(checkNewFeedXml('', GUID).isFeed).toBe(false);
  });
  it('reports the medium, so a non-music feed can be named', () => {
    expect(checkNewFeedXml(feed(GUID, 'podcast'), GUID).medium).toBe('podcast');
  });
});

describe('moveOldHostMessage: what the artist sends to the old host', () => {
  const base = { title: 'I Can\'t Sleep! (EP)', guid: GUID, oldUrl: 'https://serve.podhome.fm/rss/abc', newUrl: 'https://example.com/feed.xml', hostLabel: 'Podhome' };
  it('names the old address, the new address and the GUID', () => {
    const m = moveOldHostMessage(base);
    for (const part of [base.title, base.guid, base.oldUrl, base.newUrl, 'Podhome']) expect(m).toContain(part);
  });
  it('asks for a 301 redirect and the itunes:new-feed-url tag, and for the feed to stay up', () => {
    const m = moveOldHostMessage(base);
    expect(m).toContain('301');
    expect(m).toContain('itunes:new-feed-url');
    expect(m).toMatch(/do not delete/i);
  });
  it('does not name an invented tag', () => {
    expect(moveOldHostMessage(base)).not.toContain('podcast:newFeedUrl');
  });
  it('uses a placeholder until the new address is known, and says "your host" with no host', () => {
    const m = moveOldHostMessage({ ...base, newUrl: '', hostLabel: null });
    expect(m).toContain('<your new feed address>');
    expect(m).toContain('your host');
  });
});
