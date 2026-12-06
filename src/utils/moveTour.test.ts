/**
 * Guard for the move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Addresses come from a real search read on 2026-12-06: Wavlake albums are
 * wavlake.com/feed/music/<guid>; MSP hosted copies are musicsideproject.com/api/hosted/<guid>.
 */
import { describe, expect, it } from 'vitest';
import { createEmptyAlbum } from '../types/feed';
import { draftHasContent, hostLabel, isWavlakeFeedUrl, moveSearchRows } from './moveTour';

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

describe('hostLabel', () => {
  it('names the hosts that were seen in Podcast Index music feeds', () => {
    expect(hostLabel(`https://wavlake.com/feed/music/${FEED_GUID}`)).toBe('Wavlake');
    expect(hostLabel('https://feeds.fountain.fm/YbqPMpZ8WyvyEbtS0rOC')).toBe('Fountain');
    expect(hostLabel('https://feeds.rssblue.com/2025-new-releases-and-remasters')).toBe('RSS Blue');
    expect(hostLabel('https://serve.podhome.fm/rss/abc')).toBe('Podhome');
    expect(hostLabel(`https://musicsideproject.com/api/hosted/${FEED_GUID}`)).toBe('Music Side Project');
    expect(hostLabel(`https://new.musicsideproject.com/api/hosted/${FEED_GUID}.xml`)).toBe('Music Side Project');
    expect(hostLabel(`https://msp.podtards.com/api/hosted/${FEED_GUID}`)).toBe('Music Side Project');
  });
  it('shows the domain, without www, for any other host', () => {
    expect(hostLabel('https://www.doerfelverse.com/feeds/think-ep.xml')).toBe('doerfelverse.com');
    expect(hostLabel('https://headstarts.uk/msp/longy/x.xml')).toBe('headstarts.uk');
  });
  it('does not call a look-alike host by a known name', () => {
    expect(hostLabel('https://wavlake.com.evil.test/feed/x')).toBe('wavlake.com.evil.test');
  });
  it('gives an empty label for text that is not an address', () => {
    expect(hostLabel('')).toBe('');
    expect(hostLabel('not a url')).toBe('');
  });
});

describe('moveSearchRows', () => {
  const feed = (id: number, medium: string | undefined, url: string) => ({
    id, title: `t${id}`, podcastGuid: `g${id}`, url, image: '', ...(medium ? { medium } : {})
  });
  it('keeps every music feed in the order given, with its host and an MSP mark', () => {
    const rows = moveSearchRows([
      feed(1, 'music', `https://musicsideproject.com/api/hosted/${FEED_GUID}`),
      feed(2, 'podcast', 'https://example.com/rss.xml'),
      feed(3, 'music', 'https://wavlake.com/feed/music/8460275a-b474-4483-9225-9d23fee191b2'),
      feed(4, 'publisher', 'https://wavlake.com/feed/artist/19a8b788-e37a-4ebd-8f87-bedd88425a27'),
      feed(5, 'music', 'https://feeds.fountain.fm/YbqPMpZ8WyvyEbtS0rOC'),
      feed(6, 'music', 'https://example.org/feed.xml'),
      feed(7, undefined, 'https://wavlake.com/feed/music/x')
    ]);
    expect(rows.map(r => r.id)).toEqual([1, 3, 5, 6]);
    expect(rows.map(r => r.host)).toEqual(['Music Side Project', 'Wavlake', 'Fountain', 'example.org']);
    expect(rows.map(r => r.onMsp)).toEqual([true, false, false, false]);
  });
  it('marks a feed on the old MSP address as already on MSP too', () => {
    const [row] = moveSearchRows([feed(8, 'music', `https://msp.podtards.com/api/hosted/${FEED_GUID}`)]);
    expect(row.onMsp).toBe(true);
    expect(row.host).toBe('Music Side Project');
  });
});

describe('draftHasContent', () => {
  it('is false for no draft and for a blank new feed', () => {
    expect(draftHasContent(null)).toBe(false);
    expect(draftHasContent(createEmptyAlbum())).toBe(false);
  });
  it('is true when the draft has a title', () => {
    expect(draftHasContent({ ...createEmptyAlbum(), title: 'My album' })).toBe(true);
  });
  it('is true when a track has a title or an audio address, and false for a blank track', () => {
    const base = createEmptyAlbum();
    const track = base.tracks[0] ?? { ...base, id: 't' };
    expect(draftHasContent({ ...base, tracks: [{ ...track, title: '', enclosureUrl: '' }] })).toBe(false);
    expect(draftHasContent({ ...base, tracks: [{ ...track, title: 'Song', enclosureUrl: '' }] })).toBe(true);
    expect(draftHasContent({ ...base, tracks: [{ ...track, title: '', enclosureUrl: 'https://a.test/x.mp3' }] })).toBe(true);
  });
});
