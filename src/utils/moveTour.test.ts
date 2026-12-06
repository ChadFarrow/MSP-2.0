/**
 * Guard for the move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Addresses come from a real search read on 2026-12-06: Wavlake albums are
 * wavlake.com/feed/music/<guid>; MSP hosted copies are musicsideproject.com/api/hosted/<guid>.
 */
import { describe, expect, it } from 'vitest';
import { createEmptyAlbum } from '../types/feed';
import { draftHasContent, hostLabel, isWavlakeFeedUrl, isWavlakeRecipient, moveChecks, moveSearchRows, type MoveCheck } from './moveTour';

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

describe('moveChecks', () => {
  const WAV_NODE = '02682b7c86f474d082fa9d274c3751291225448468691784c6f112187de975a8c2';
  const wavlakeAlbum = () => {
    const base = createEmptyAlbum();
    const track = { ...base.tracks[0], title: 'Song', enclosureUrl: `https://op3.dev/e,pg=${FEED_GUID}/stream.wavlake.com/v1/feed-audio/abc`, trackArtUrl: '' };
    return {
      ...base,
      author: 'Sara Jade (Wavlake)',
      link: 'https://feeds.wavlake.com/v1/album/naddr1abc',
      ownerName: 'Wavlake',
      ownerEmail: 'support@wavlake.com',
      imageUrl: 'https://images.wavlake.com/60a5.jpg',
      value: { ...base.value, recipients: [
        { name: 'Artist', address: 'sara@strike.me', split: 90, type: 'lnaddress' as const },
        { name: 'Wavlake', address: 'wavlake@wavlake.com', split: 10, type: 'lnaddress' as const, fee: true }
      ] },
      tracks: [track, { ...track, title: 'Song 2', enclosureUrl: 'https://cdn.example.org/two.mp3' }]
    };
  };
  const byId = (checks: MoveCheck[]) => Object.fromEntries(checks.map(c => [c.id, c]));

  it('flags every Wavlake value of a Wavlake album, and counts the tracks', () => {
    const c = byId(moveChecks(wavlakeAlbum()));
    expect(Object.keys(c)).toEqual(['artist', 'website', 'ownerName', 'ownerEmail', 'payment', 'audio', 'art']);
    for (const id of ['artist', 'website', 'ownerName', 'ownerEmail', 'payment', 'art']) expect(c[id].done).toBe(false);
    expect(c.audio.done).toBe(false);
    expect(c.audio.count).toBe(1);
  });
  it('lists the artist name only when it has Wavlake in it, in any case and place', () => {
    const ids = (author: string) => moveChecks({ ...wavlakeAlbum(), author }).map(c => c.id);
    expect(ids('Sara Jade')).toEqual(['website', 'ownerName', 'ownerEmail', 'payment', 'audio', 'art']);
    expect(ids('')).not.toContain('artist');
    for (const name of ['Sara Jade (Wavlake)', 'Sara Jade (wavlake)', 'WAVLAKE: Sara Jade']) {
      const c = byId(moveChecks({ ...wavlakeAlbum(), author: name }));
      expect(c.artist.done).toBe(false);
    }
  });
  it('lists the owner name only when it has Wavlake in it', () => {
    const ids = (ownerName: string) => moveChecks({ ...wavlakeAlbum(), ownerName }).map(c => c.id);
    expect(ids('Sara Jade')).not.toContain('ownerName');
    expect(ids('')).not.toContain('ownerName');
    expect(ids('Wavlake')).toContain('ownerName');
    expect(ids('sara jade (WAVLAKE)')).toContain('ownerName');
  });
  it('marks each item done once the value no longer points to Wavlake', () => {
    const fixed = {
      ...wavlakeAlbum(), author: 'Sara Jade', ownerName: 'Sara Jade', link: 'https://sarajade.example',
      ownerEmail: 'sara@example.org', imageUrl: 'https://sarajade.example/cover.jpg',
      value: { ...wavlakeAlbum().value, recipients: [{ name: 'Sara', address: 'sara@strike.me', split: 100, type: 'lnaddress' as const }] },
      tracks: wavlakeAlbum().tracks.map(t => ({ ...t, enclosureUrl: 'https://cdn.example.org/a.mp3' }))
    };
    const checks = moveChecks(fixed);
    expect(checks.every(c => c.done)).toBe(true);
  });
  it('sees the Wavlake node address, and a Wavlake split inside a track value', () => {
    const a = wavlakeAlbum();
    const node = { name: 'x', address: WAV_NODE, split: 5, type: 'node' as const };
    const noChannel = { ...a, value: { ...a.value, recipients: [{ name: 'Sara', address: 'sara@strike.me', split: 100, type: 'lnaddress' as const }] } };
    expect(byId(moveChecks(noChannel)).payment.done).toBe(true);
    const inTrack = { ...noChannel, tracks: [{ ...noChannel.tracks[0], overrideValue: true, value: { ...a.value, recipients: [node] } }] };
    expect(byId(moveChecks(inTrack)).payment.done).toBe(false);
  });
  it('sees Wavlake cover art and audio on a Wavlake domain, track art too', () => {
    const a = { ...wavlakeAlbum(), imageUrl: 'https://sarajade.example/c.jpg' };
    expect(byId(moveChecks(a)).art.done).toBe(true);
    const t0 = { ...a.tracks[0], enclosureUrl: 'https://stream.wavlake.com/x.mp3', trackArtUrl: 'https://cdn.wavlake.com/x.jpg' };
    const c = byId(moveChecks({ ...a, tracks: [t0] }));
    expect(c.art.done).toBe(false);
    expect(c.audio.done).toBe(false);
  });
  it('flags only addresses on the host\'s own domain: Google storage and the old CDN pass', () => {
    // Chad, 2026-12-06: "anything that's wavlake.com needs change". A file name with wavlake in it does not count.
    const a = { ...wavlakeAlbum(), imageUrl: 'https://storage.googleapis.com/wavlake-images/migrated/60a5.jpg' };
    const t0 = { ...a.tracks[0], enclosureUrl: 'https://d12wklypp119aj.cloudfront.net/track/x.mp3', trackArtUrl: 'https://d12wklypp119aj.cloudfront.net/image/x.jpg' };
    const c = byId(moveChecks({ ...a, tracks: [t0] }));
    expect(c.art.done).toBe(true);
    expect(c.audio.done).toBe(true);
  });
  it('does not flag look-alike hosts or a track with no address', () => {
    const a = { ...wavlakeAlbum(), link: 'https://wavlake.com.evil.test/x', ownerEmail: 'a@notwavlake.com',
      tracks: [{ ...wavlakeAlbum().tracks[0], enclosureUrl: '' }], imageUrl: '', author: 'Sara Jade', ownerName: '' };
    const c = byId(moveChecks({ ...a, value: { ...a.value, recipients: [] } }));
    expect(c.website.done).toBe(true);
    expect(c.ownerEmail.done).toBe(true);
    expect(c.audio.done).toBe(true);
    expect(c.art.done).toBe(true);
    expect(c.artist).toBeUndefined();
  });
});

describe('isWavlakeRecipient', () => {
  const r = (address: string, name = 'x', type: 'lnaddress' | 'node' = 'lnaddress') => ({ name, address, split: 10, type });
  it('is true for a wavlake.com Lightning address, a subdomain, Wavlake\'s node and the name Wavlake', () => {
    expect(isWavlakeRecipient(r('wavlake@wavlake.com'))).toBe(true);
    expect(isWavlakeRecipient(r('Pay@Wavlake.com'))).toBe(true);
    expect(isWavlakeRecipient(r('a@pay.wavlake.com'))).toBe(true);
    expect(isWavlakeRecipient(r('02682b7c86f474d082fa9d274c3751291225448468691784c6f112187de975a8c2', 'x', 'node'))).toBe(true);
    expect(isWavlakeRecipient(r('sara@strike.me', ' Wavlake '))).toBe(true);
  });
  it('is false for the artist and for look-alike domains', () => {
    expect(isWavlakeRecipient(r('sarajademusic@strike.me', 'Artist'))).toBe(false);
    expect(isWavlakeRecipient(r('a@notwavlake.com'))).toBe(false);
    expect(isWavlakeRecipient(r('a@wavlake.com.evil.test'))).toBe(false);
    expect(isWavlakeRecipient(r(''))).toBe(false);
  });
});
