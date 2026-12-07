import { describe, expect, it } from 'vitest';
import { checkNewFeedXml, moveOldHostMessage, mediaTargets, summarizeMedia, mediaLines } from './moveFinish';
import { LINK_CHECK_LIMIT, type LinkTarget } from './linkCheck';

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

describe('media checks: the audio and cover art of the new feed', () => {
  const track = (id: string, audio: string, art = '') => `<item><title>${id}</title><guid>${id}</guid>
    <enclosure url="${audio}" length="1" type="audio/mpeg"/>${art ? `<itunes:image href="${art}"/>` : ''}</item>`;
  const feedWith = (items: string, cover = 'https://cdn.example.com/cover.jpg') => `<?xml version="1.0"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel><title>Album</title><podcast:guid>${GUID}</podcast:guid>
    <itunes:image href="${cover}"/>${items}</channel></rss>`;

  it('lists the cover, each track file and each track art once', () => {
    const { album } = checkNewFeedXml(feedWith(track('a', 'https://cdn.example.com/a.mp3', 'https://cdn.example.com/a.jpg') + track('b', 'https://cdn.example.com/b.mp3')), GUID);
    const targets = mediaTargets(album!);
    expect(targets.map(t => [t.kind, t.url])).toEqual([
      ['image', 'https://cdn.example.com/cover.jpg'],
      ['audio', 'https://cdn.example.com/a.mp3'],
      ['image', 'https://cdn.example.com/a.jpg'],
      ['audio', 'https://cdn.example.com/b.mp3'],
    ]);
  });
  it('lists a file that many tracks share once', () => {
    const { album } = checkNewFeedXml(feedWith(track('a', 'https://cdn.example.com/a.mp3') + track('b', 'https://cdn.example.com/a.mp3')), GUID);
    expect(mediaTargets(album!).filter(t => t.kind === 'audio')).toHaveLength(1);
  });

  const t = (url: string, kind: 'audio' | 'image'): LinkTarget => ({ url, kind, roles: [kind === 'audio' ? 'enclosure' : 'artwork'], trackIds: [] });
  const targets = [t('https://x/cover.jpg', 'image'), t('https://x/a.mp3', 'audio'), t('https://x/b.mp3', 'audio')];

  it('is not done and not green while a file has no result', () => {
    const s = summarizeMedia(targets, { 'https://x/cover.jpg': { status: 'ok' }, 'https://x/a.mp3': { status: 'ok' } });
    expect(s).toMatchObject({ done: false, allOk: false });
    expect(s.audio).toMatchObject({ total: 2, ok: 1 });
    expect(s.art).toMatchObject({ total: 1, ok: 1 });
  });
  it('is green only when every file loads', () => {
    const ok = Object.fromEntries(targets.map(x => [x.url, { status: 'ok' } as const]));
    expect(summarizeMedia(targets, ok)).toMatchObject({ done: true, allOk: true });
  });
  it('names each broken file, and is not green', () => {
    const s = summarizeMedia(targets, {
      'https://x/cover.jpg': { status: 'broken' }, 'https://x/a.mp3': { status: 'ok' }, 'https://x/b.mp3': { status: 'broken' }
    });
    expect(s).toMatchObject({ done: true, allOk: false });
    expect(s.art.broken).toEqual(['https://x/cover.jpg']);
    expect(s.audio.broken).toEqual(['https://x/b.mp3']);
  });
  it('does not call a timeout or an unplayable format green, and does not call it broken', () => {
    const s = summarizeMedia(targets, {
      'https://x/cover.jpg': { status: 'ok' }, 'https://x/a.mp3': { status: 'unknown', reason: 'timeout' }, 'https://x/b.mp3': { status: 'unknown', reason: 'format' }
    });
    expect(s).toMatchObject({ done: true, allOk: false });
    expect(s.audio).toMatchObject({ broken: [], unconfirmed: 2 });
  });
  it('a feed with no files has nothing to check and is not green', () => {
    expect(summarizeMedia([], {})).toMatchObject({ done: true, allOk: false });
  });
  it('checks at most LINK_CHECK_LIMIT files', () => {
    const many = Array.from({ length: 150 }, (_, i) => `<item><title>${i}</title><guid>g${i}</guid><enclosure url="https://cdn.example.com/${i}.mp3" length="1" type="audio/mpeg"/></item>`).join('');
    const { album } = checkNewFeedXml(feedWith(many), GUID);
    expect(mediaTargets(album!)).toHaveLength(LINK_CHECK_LIMIT);
  });
});

describe('mediaLines: what the artist reads for the audio and the art', () => {
  const g = (o: Partial<{ total: number; ok: number; broken: string[]; unconfirmed: number }>) => ({ total: 3, ok: 0, broken: [], unconfirmed: 0, ...o });
  const sum = (audio: ReturnType<typeof g>, art: ReturnType<typeof g>) => ({ audio, art, done: false, allOk: false });
  const texts = (s: ReturnType<typeof sum>) => mediaLines(s).map(l => l.text);

  it('shows progress while files are still loading', () => {
    expect(texts(sum(g({ ok: 1 }), g({ total: 2, ok: 2 })))).toEqual(['… Checking audio files (1 of 3)', '✓ All 2 images load']);
  });
  it('names each file that did not load', () => {
    expect(texts(sum(g({ ok: 1, broken: ['https://x/a.mp3', 'https://x/b.mp3'] }), g({ total: 1, ok: 1 }))))
      .toEqual(['✗ 2 of 3 audio files did not load: https://x/a.mp3, https://x/b.mp3', '✓ All 1 images load']);
  });
  it('says a file with no answer could not be confirmed, and is not green', () => {
    const lines = mediaLines(sum(g({ ok: 2, unconfirmed: 1 }), g({ total: 1, ok: 1 })));
    expect(lines[0]).toMatchObject({ key: 'audio', className: 'move-bad' });
    expect(lines[0].text).toContain('could not be confirmed');
  });
  it('flags a feed with no audio at all, and shows no art line when there is no art', () => {
    expect(mediaLines(sum(g({ total: 0 }), g({ total: 0 })))).toEqual([{ key: 'audio', className: 'move-bad', text: '✗ The feed has no audio files' }]);
  });
});
