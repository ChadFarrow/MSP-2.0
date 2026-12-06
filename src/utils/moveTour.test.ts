/**
 * Guard for the move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Addresses come from a real search read on 2026-12-06: Wavlake albums are
 * wavlake.com/feed/music/<guid>; MSP hosted copies are musicsideproject.com/api/hosted/<guid>.
 */
import { describe, expect, it } from 'vitest';
import { isWavlakeFeedUrl, moveSearchRows } from './moveTour';

const FEED_GUID = '7192ec54-3aa2-5c61-987b-51bf75f68568';

describe('isWavlakeFeedUrl', () => {
  it('accepts a Wavlake feed address', () => {
    expect(isWavlakeFeedUrl(`https://wavlake.com/feed/music/${FEED_GUID}`)).toBe(true);
  });
  it('refuses an MSP-hosted feed, a look-alike host and an empty string', () => {
    expect(isWavlakeFeedUrl(`https://musicsideproject.com/api/hosted/${FEED_GUID}`)).toBe(false);
    expect(isWavlakeFeedUrl('https://wavlake.com.evil.test/feed/x')).toBe(false);
    expect(isWavlakeFeedUrl('')).toBe(false);
  });
});

describe('moveSearchRows', () => {
  const feed = (id: number, medium: string | undefined, url: string) => ({
    id, title: `t${id}`, podcastGuid: `g${id}`, url, image: '', ...(medium ? { medium } : {})
  });
  it('keeps music feeds on Wavlake or MSP, marks MSP rows, and puts Wavlake first', () => {
    const rows = moveSearchRows([
      feed(1, 'music', `https://musicsideproject.com/api/hosted/${FEED_GUID}`),
      feed(2, 'podcast', 'https://example.com/rss.xml'),
      feed(3, 'music', 'https://wavlake.com/feed/music/8460275a-b474-4483-9225-9d23fee191b2'),
      feed(4, 'publisher', 'https://wavlake.com/feed/artist/19a8b788-e37a-4ebd-8f87-bedd88425a27'),
      feed(5, 'music', 'https://example.org/feed.xml')
    ]);
    expect(rows.map(r => r.id)).toEqual([3, 1]);
    expect(rows.map(r => r.onMsp)).toEqual([false, true]);
  });
});
