/**
 * Guard for the move tour's search (design: docs/superpowers/specs/2026-12-06-move-tour-design.md).
 * Addresses come from a real search read on 2026-12-06: Wavlake albums are
 * wavlake.com/feed/music/<guid>; MSP hosted copies are musicsideproject.com/api/hosted/<guid>.
 */
import { describe, expect, it } from 'vitest';
import { createEmptyAlbum, createEmptyTrack, createSupportRecipients, isCommunitySupport } from '../types/feed';
import { draftHasContent, hostLabel, isWavlakeFeedUrl, isWavlakeRecipient, moveChecks, moveSearchRows, moveValueRecipients, moveWithoutHostPublishers, moveRecipientFlag, findKeysendWallets, findMoveHost, MOVE_SAVE_DESTINATIONS, moveIssuesOpen, moveSaveDestinations, getMoveHost, isHostAddress, isLightningAddress, moveKeysendToLightningAddress, moveValueBlocks, MOVE_HOSTS, WAVLAKE_HOST, type MoveCheck } from './moveTour';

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

describe('moveValueRecipients', () => {
  const ln = (name: string, address: string, split: number, extra = {}) => ({ name, address, split, type: 'lnaddress' as const, ...extra });
  const wavlake = ln('Wavlake', 'wavlake@wavlake.com', 10, { fee: true });
  const sara = ln('Artist', 'sarajademusic@strike.me', 90);
  const support = () => createSupportRecipients();

  it('drops the Wavlake row, gives the one artist wallet 98, and adds the 1% MSP and Podcast Index splits', () => {
    const r = moveValueRecipients([sara, wavlake]);
    expect(r.outcome).toBe('single');
    expect(r.recipients.map(x => [x.address, x.split])).toEqual([
      ['sarajademusic@strike.me', 98], [support()[0].address, 1], ['podcastindex@getalby.com', 1]
    ]);
    expect(r.recipients[0].name).toBe('Artist');
    expect(r.removed).toBe(1);
  });
  it('gives no recipients when only the host was there, so the artist must add a wallet', () => {
    const r = moveValueRecipients([ln('Wavlake', 'wavlake@wavlake.com', 100)]);
    expect(r.outcome).toBe('wallet');
    expect(r.recipients).toEqual([]);
    expect(r.removed).toBe(1);
  });
  it('treats an empty value block that held only a Wavlake node the same way', () => {
    const node = { name: 'Wavlake', address: '02682b7c86f474d082fa9d274c3751291225448468691784c6f112187de975a8c2', split: 100, type: 'node' as const };
    expect(moveValueRecipients([node]).outcome).toBe('wallet');
  });
  it('removes the host rows but leaves several artist wallets and their splits alone (undecided), with the support splits added', () => {
    const lena = ln('Lena', 'lena@strike.me', 30);
    const r = moveValueRecipients([sara, lena, wavlake]);
    expect(r.outcome).toBe('multi');
    expect(r.recipients.map(x => [x.address, x.split])).toEqual([
      ['sarajademusic@strike.me', 90], ['lena@strike.me', 30], [support()[0].address, 1], ['podcastindex@getalby.com', 1]
    ]);
  });
  it('changes nothing when no row is Wavlake\'s', () => {
    const input = [sara, ...support()];
    const r = moveValueRecipients(input);
    expect(r.outcome).toBe('unchanged');
    expect(r.recipients).toEqual(input);
    expect(r.removed).toBe(0);
  });
  it('does not duplicate support splits that the feed already had', () => {
    const r = moveValueRecipients([sara, ...support(), wavlake]);
    expect(r.recipients.filter(x => x.address === 'podcastindex@getalby.com')).toHaveLength(1);
    expect(r.recipients[0].split).toBe(98);
  });
});

describe('moveChecks payment', () => {
  const base = () => ({ ...createEmptyAlbum(), tracks: [] });
  it('asks for a wallet when the value block has no artist recipient, and says the Wavlake address was removed', () => {
    const c = moveChecks({ ...base(), value: { ...base().value, recipients: [] } }).find(x => x.id === 'payment');
    expect(c?.done).toBe(false);
    expect(c?.label).toBe('Your payment address');
  });
  it('is done with one artist wallet and the support splits that total 100', () => {
    const recipients = [{ name: 'A', address: 'a@strike.me', split: 98, type: 'lnaddress' as const }, ...createSupportRecipients()];
    const checks = moveChecks({ ...base(), value: { ...base().value, recipients } });
    expect(checks.find(x => x.id === 'payment')?.done).toBe(true);
    expect(checks.find(x => x.id === 'splits')).toBeUndefined();
  });
  it('lists a split-total item when the splits do not add up to 100', () => {
    const recipients = [{ name: 'A', address: 'a@strike.me', split: 90, type: 'lnaddress' as const }, { name: 'B', address: 'b@strike.me', split: 30, type: 'lnaddress' as const }];
    const c = moveChecks({ ...base(), value: { ...base().value, recipients } }).find(x => x.id === 'splits');
    expect(c?.done).toBe(false);
  });
  it('after a move with two wallets at 45 and 45, asks for 98 and leaves the numbers alone', () => {
    const a = { name: 'A', address: 'a@strike.me', split: 45, type: 'lnaddress' as const };
    const b = { name: 'B', address: 'b@strike.me', split: 45, type: 'lnaddress' as const };
    const moved = moveValueRecipients([a, b, { name: 'Wavlake', address: 'wavlake@wavlake.com', split: 10, type: 'lnaddress' as const, fee: true }]);
    expect(moved.recipients.filter(r => !isCommunitySupport(r)).map(r => r.split)).toEqual([45, 45]);
    const c = moveChecks({ ...base(), value: { ...base().value, recipients: moved.recipients } }).find(x => x.id === 'splits');
    expect(c?.done).toBe(false);
    expect(c?.note).toBe('Your wallets add up to 90. They must add up to 98.');
    const fixed = moved.recipients.map(r => (r.address === 'a@strike.me' || r.address === 'b@strike.me' ? { ...r, split: 49 } : r));
    expect(moveChecks({ ...base(), value: { ...base().value, recipients: fixed } }).find(x => x.id === 'splits')).toBeUndefined();
  });
});

describe('moveWithoutHostPublishers', () => {
  const wl = (guid: string) => ({ feedGuid: guid, feedUrl: `https://feeds.wavlake.com/v1/channel/${guid}` });
  const own = { feedGuid: 'aead72bf-fd98-53ed-81c9-57306d880ecf', feedUrl: 'https://www.doerfelverse.com/feeds/doerfels-pubfeed.xml' };

  it('removes nothing from a feed with no publisher link', () => {
    expect(moveWithoutHostPublishers(createEmptyAlbum()).removed).toBe(0);
  });
  it('removes the publisher link of a feed on wavlake.com (Sara Jade)', () => {
    const r = moveWithoutHostPublishers({ ...createEmptyAlbum(), publisher: wl('a8ad6318-7312-4f77-adbf-80b54944c8da') });
    expect(r).toEqual({ publisher: undefined, additionalPublishers: undefined, removed: 1 });
  });
  it('keeps a self-hosted publisher link (the Doerfels, 2026-12-06)', () => {
    const r = moveWithoutHostPublishers({ ...createEmptyAlbum(), publisher: own });
    expect(r).toEqual({ publisher: own, additionalPublishers: undefined, removed: 0 });
  });
  it('removes only the Wavlake party when a label and Wavlake are both listed, and promotes the one left', () => {
    const a = { ...createEmptyAlbum(), publisher: wl('x'), additionalPublishers: [own, wl('y')] };
    const r = moveWithoutHostPublishers(a);
    expect(r).toEqual({ publisher: own, additionalPublishers: undefined, removed: 2 });
  });
  it('keeps a publisher link with no address, because it cannot be told from a self-hosted one', () => {
    const r = moveWithoutHostPublishers({ ...createEmptyAlbum(), publisher: { feedGuid: 'z', feedUrl: '' } });
    expect(r.removed).toBe(0);
    expect(r.publisher?.feedGuid).toBe('z');
  });
});

describe('a wallet hosted on wavlake.com is dead after the move (Chad, 2026-12-06)', () => {
  const ln = (name: string, address: string, split: number, extra = {}) => ({ name, address, split, type: 'lnaddress' as const, ...extra });
  const fee = ln('Wavlake', 'wavlake@wavlake.com', 10, { fee: true });
  const support = () => createSupportRecipients();

  it('keeps the row of an artist on a wavlake.com address, blanks the address and keeps the split (3-row feed "PROOF OF KEYS 25 REMIX")', () => {
    const r = moveValueRecipients([ln('Artist', 'billiv@wavlake.com', 45), ln('Artist', 'manlikekweks@coinos.io', 45), fee]);
    expect(r.outcome).toBe('multi');
    expect(r.recipients.map(x => [x.address, x.split])).toEqual([
      ['', 45], ['manlikekweks@coinos.io', 45], [support()[0].address, 1], ['podcastindex@getalby.com', 1]
    ]);
    expect(r.recipients[0].name).toBe('Artist');
    expect([r.removed, r.cleared]).toEqual([1, 1]);
  });
  it('gives the only wallet 98 even when its address was on wavlake.com, with the address blank for the artist to fill in', () => {
    const r = moveValueRecipients([ln('Artist', 'underthemulgagroove@wavlake.com', 90), fee]);
    expect(r.outcome).toBe('single');
    expect(r.recipients.map(x => [x.address, x.split])).toEqual([['', 98], [support()[0].address, 1], ['podcastindex@getalby.com', 1]]);
  });
  it('still gives no recipients when only the Wavlake fee row or node was there', () => {
    expect(moveValueRecipients([fee]).outcome).toBe('wallet');
  });
  it('asks for an address while a wallet row has none, and never marks the Wavlake payment as done', () => {
    const a = { ...createEmptyAlbum(), value: { type: 'lightning', method: 'keysend', recipients: [ln('Artist', '', 98), ...support()] } };
    const payment = moveChecks(a as never).find(c => c.id === 'payment');
    expect(payment?.done).toBe(false);
    expect(payment?.label).toBe('Your payment address');
  });
  it('words the flag on a row: a Wavlake address says it points to Wavlake, a blank one asks for an address', () => {
    expect(moveRecipientFlag(ln('Artist', 'x@wavlake.com', 50))).toBe('Change: points to Wavlake');
    expect(moveRecipientFlag(ln('Artist', '', 45))).toBe('Add your address: the Wavlake one was removed');
    expect(moveRecipientFlag(ln('Artist', 'a@strike.me', 90))).toBeNull();
  });
});

describe('the host a feed is moving from (Chad, 2026-12-06: scrub whatever host the feed links to)', () => {
  const fountain = getMoveHost('fountain')!;
  const rssblue = getMoveHost('rssblue')!;
  const ln = (name: string, address: string, split: number, extra = {}) => ({ name, address, split, type: 'lnaddress' as const, ...extra });

  it('finds the host from the feed address, on its domain or a subdomain', () => {
    expect(findMoveHost('https://wavlake.com/feed/music/x')?.id).toBe('wavlake');
    expect(findMoveHost('https://feeds.wavlake.com/v1/album/naddr1abc')?.id).toBe('wavlake');
    expect(findMoveHost('https://feeds.fountain.fm/show/abc')?.id).toBe('fountain');
    expect(findMoveHost('https://feeds.rssblue.com/abc')?.id).toBe('rssblue');
    expect(findMoveHost('https://serve.podhome.fm/rss/abc')?.id).toBe('podhome');
  });
  it('finds no host for a self-hosted feed, an MSP feed, or text that is not an address', () => {
    expect(findMoveHost('https://www.doerfelverse.com/feeds/xmas08.xml')).toBeNull();
    expect(findMoveHost('https://musicsideproject.com/api/hosted/abc')).toBeNull();
    expect(findMoveHost('not an address')).toBeNull();
    expect(getMoveHost(null)).toBeNull();
  });
  it('lists the hosts the search names, each with a label and a domain', () => {
    expect(MOVE_HOSTS.map(h => h.label)).toEqual(['Wavlake', 'Fountain', 'RSS Blue', 'Podhome', 'Epoch Radio']);
    expect(MOVE_HOSTS.every(h => h.domains.length > 0)).toBe(true);
  });
  it('checks an address against the chosen host only', () => {
    expect(isHostAddress('https://feeds.fountain.fm/a.mp3', fountain)).toBe(true);
    expect(isHostAddress('https://op3.dev/e,pg=x/fountain.fm/a.mp3', fountain)).toBe(true);
    expect(isHostAddress('https://wavlake.com/a.mp3', fountain)).toBe(false);
    expect(isHostAddress('https://fountain.fm/a.mp3', WAVLAKE_HOST)).toBe(false);
  });
  it('marks the website, audio, art and owner email on the host that the feed is leaving', () => {
    const a = {
      ...createEmptyAlbum(),
      link: 'https://fountain.fm/show/x', ownerEmail: 'team@fountain.fm', imageUrl: 'https://fountain.fm/i.jpg',
      tracks: [{ ...createEmptyTrack(1), enclosureUrl: 'https://feeds.fountain.fm/t.mp3' }, { ...createEmptyTrack(2), enclosureUrl: 'https://example.com/t.mp3' }]
    };
    const c = moveChecks(a, fountain);
    expect(c.filter(x => !x.done && x.id !== 'payment').map(x => x.id).sort()).toEqual(['art', 'audio', 'ownerEmail', 'website']);
    expect(c.find(x => x.id === 'audio')?.count).toBe(1);
  });
  it('shows no payment item for a host whose value rules are not known yet', () => {
    expect(moveChecks(createEmptyAlbum(), rssblue).some(x => x.id === 'payment' || x.id === 'splits')).toBe(false);
  });
  it('lists the artist name only when it has the host name in it', () => {
    const a = { ...createEmptyAlbum(), author: 'Band (Fountain)' };
    expect(moveChecks(a, fountain).some(x => x.id === 'artist')).toBe(true);
    expect(moveChecks(a, WAVLAKE_HOST).some(x => x.id === 'artist')).toBe(false);
  });
  it('does not touch a Fountain wallet in a Wavlake feed (donky@fountain.fm stays)', () => {
    const rows = [ln('Artist', 'donky@fountain.fm', 90), ln('Wavlake', 'wavlake@wavlake.com', 10, { fee: true })];
    const r = moveValueRecipients(rows, WAVLAKE_HOST);
    expect(r.recipients.find(x => x.address === 'donky@fountain.fm')?.split).toBe(98);
    expect(r.cleared).toBe(0);
  });
  it('leaves the value block alone for a host with no value rules yet', () => {
    const rows = [ln('Artist', 'a@strike.me', 90), ln('RSS Blue', 'fee@rssblue.com', 10, { fee: true })];
    expect(moveValueRecipients(rows, rssblue).outcome).toBe('unchanged');
  });
  it('removes only Fountain\'s own fee row and keeps the artist\'s Fountain wallet, which works without Fountain hosting (Chad, 2026-12-06)', () => {
    const rows = [ln('vinterkarusell@fountain.fm', 'vinterkarusell@fountain.fm', 90), ln('Fountain', 'boostbot@fountain.fm', 10)];
    const r = moveValueRecipients(rows, fountain);
    expect(r.outcome).toBe('single');
    expect([r.removed, r.cleared]).toEqual([1, 0]);
    expect(r.recipients.map(x => [x.address, x.split])).toEqual([['vinterkarusell@fountain.fm', 98], [createSupportRecipients()[0].address, 1], ['podcastindex@getalby.com', 1]]);
    expect(moveChecks({ ...createEmptyAlbum(), value: { type: 'lightning', method: 'keysend', recipients: r.recipients } }, fountain).find(x => x.id === 'payment')?.done).toBe(true);
    expect(moveRecipientFlag(rows[0], fountain)).toBeNull();
  });
  it('removes only that host\'s publisher link', () => {
    const wl = { feedGuid: 'a', feedUrl: 'https://feeds.wavlake.com/v1/channel/a' };
    const ft = { feedGuid: 'b', feedUrl: 'https://feeds.fountain.fm/pub/b' };
    expect(moveWithoutHostPublishers({ ...createEmptyAlbum(), publisher: ft }, fountain).removed).toBe(1);
    expect(moveWithoutHostPublishers({ ...createEmptyAlbum(), publisher: wl }, fountain).removed).toBe(0);
  });
  it('words the flags with the host name', () => {
    expect(moveRecipientFlag(ln('Artist', 'x@wavlake.com', 50), WAVLAKE_HOST)).toBe('Change: points to Wavlake');
  });
});

describe('moveValueBlocks: the track-level value blocks of a Wavlake feed (96% of them, bob 2026-12-06)', () => {
  const node = '02682b7c86f474d082fa9d274c3751291225448468691784c6f112187de975a8c2';
  const nodeRow = { name: 'Radon via Wavlake', address: node, split: 100, type: 'node' as const, customKey: '16180339', customValue: 'g' };
  const block = (recipients: typeof nodeRow[]) => ({ type: 'lightning', method: 'keysend', recipients });
  const ln = (name: string, address: string, split: number, extra = {}) => ({ name, address, split, type: 'lnaddress' as const, ...extra });

  it('empties the channel block and sends each track back to inheriting it (old shape)', () => {
    const a = { ...createEmptyAlbum(), value: block([nodeRow]), tracks: [1, 2].map(n => ({ ...createEmptyTrack(n), overrideValue: true, value: block([nodeRow]) })) };
    const r = moveValueBlocks(a as never, WAVLAKE_HOST);
    expect(r.outcome).toBe('wallet');
    expect(r.value?.recipients).toEqual([]);
    expect(r.tracks?.every(t => t.overrideValue === false && t.value?.recipients.length === 0)).toBe(true);
  });
  it('cleans a track block that still has its own artist wallet, like the channel block', () => {
    const a = {
      ...createEmptyAlbum(), value: { type: 'lightning', method: 'keysend', recipients: [ln('Artist', 'a@strike.me', 90), ln('Wavlake', 'wavlake@wavlake.com', 10, { fee: true })] },
      tracks: [{ ...createEmptyTrack(1), overrideValue: true, value: { type: 'lightning', method: 'keysend', recipients: [ln('Artist', 'b@strike.me', 90), ln('Wavlake', 'wavlake@wavlake.com', 10, { fee: true })] } }]
    };
    const r = moveValueBlocks(a as never, WAVLAKE_HOST);
    expect(r.tracks?.[0].overrideValue).toBe(true);
    expect(r.tracks?.[0]?.value?.recipients.map(x => [x.address, x.split])).toEqual([['b@strike.me', 98], [createSupportRecipients()[0].address, 1], ['podcastindex@getalby.com', 1]]);
  });
  it('sends a track back to inheriting when its cleaned block equals the album block, so it follows a later change (Chad, 2026-12-06)', () => {
    const rows = () => [ln('Artist', 'a@strike.me', 90), ln('Wavlake', 'wavlake@wavlake.com', 10, { fee: true })];
    const a = {
      ...createEmptyAlbum(), value: { type: 'lightning', method: 'keysend', recipients: rows() },
      tracks: [{ ...createEmptyTrack(1), overrideValue: true, value: { type: 'lightning', method: 'keysend', recipients: rows() } }]
    };
    const r = moveValueBlocks(a as never, WAVLAKE_HOST);
    expect(r.tracks?.[0].overrideValue).toBe(false);
    expect(r.value?.recipients[0].split).toBe(98);
  });
  it('changes nothing when no block has a host row', () => {
    const a = { ...createEmptyAlbum(), tracks: [createEmptyTrack(1)] };
    const r = moveValueBlocks(a as never, WAVLAKE_HOST);
    expect(r).toMatchObject({ outcome: 'unchanged', removed: 0, cleared: 0 });
    expect(r.value).toBeUndefined();
    expect(r.tracks).toBeUndefined();
  });
  it('asks for an address while a track block has a wallet row with none', () => {
    const a = { ...createEmptyAlbum(), tracks: [{ ...createEmptyTrack(1), overrideValue: true, value: { type: 'lightning', method: 'keysend', recipients: [ln('Artist', '', 98)] } }] };
    expect(moveChecks(a as never, WAVLAKE_HOST).find(c => c.id === 'payment')?.done).toBe(false);
  });
});

describe('Epoch Radio (real feeds "Terrible Fight" and a Sara Jade one, 2026-12-06)', () => {
  const epoch = getMoveHost('epoch')!;
  const ln = (name: string, address: string, split: number) => ({ name, address, split, type: 'lnaddress' as const });
  const rows = () => [
    ln('Epoch Radio Hosting', 'epochhosting@epochwallet.xyz', 8),
    ln('Epoch Radio Services', 'epoch-radio-features@epochwallet.xyz', 1),
    ln('Phantom Power Music', 'radio@epochwallet.xyz', 1),
    ln('The Trusted', 'thetrustedband@fountain.fm', 90)
  ];

  it('finds the host from the feed address and labels it in the search', () => {
    expect(findMoveHost('https://epochradio.com/feed/the-trusted-terrible-fight')?.id).toBe('epoch');
    expect(hostLabel('https://epochradio.com/feed/x')).toBe('Epoch Radio');
  });
  it('marks audio and art on Epoch\'s own storage project, and no other Supabase project', () => {
    expect(isHostAddress('https://ytrdgmoucoypnximyqhi.supabase.co/storage/v1/object/public/artwork/a/cover.jpg', epoch)).toBe(true);
    expect(isHostAddress('https://someoneelse.supabase.co/storage/v1/object/public/a.jpg', epoch)).toBe(false);
  });
  it('removes the two Epoch fee rows only; the label and the artist keep their splits', () => {
    const r = moveValueRecipients(rows(), epoch);
    expect(r.outcome).toBe('multi');
    expect([r.removed, r.cleared]).toEqual([2, 0]);
    expect(r.recipients.map(x => [x.address, x.split])).toEqual([
      ['radio@epochwallet.xyz', 1], ['thetrustedband@fountain.fm', 90], [createSupportRecipients()[0].address, 1], ['podcastindex@getalby.com', 1]
    ]);
  });
  it('does not flag the band\'s own website', () => {
    const a = { ...createEmptyAlbum(), link: 'https://www.thetrusted.co.uk/' };
    expect(moveChecks(a, epoch).find(c => c.id === 'website')?.done).toBe(true);
  });
});

describe('keysend wallets: suggest a Lightning address, never force it (Chad, 2026-12-06)', () => {
  const KEY = '0318cd91fe43b9f015707e3f5575154664a6aab931b102a910e7b6212a8e9a6dc3';
  const node = (address = KEY, split = 98) => ({ name: 'Insomniak', address, split, type: 'node' as const, customKey: '696969', customValue: '11' });
  const album = () => ({
    ...createEmptyAlbum(),
    value: { type: 'lightning' as const, method: 'keysend', recipients: [node(), ...createSupportRecipients()] },
    tracks: [{ ...createEmptyTrack(1), overrideValue: true, value: { type: 'lightning' as const, method: 'keysend', recipients: [node(), ...createSupportRecipients()] } }]
  });

  it('finds each distinct node public key once, with how many rows use it', () => {
    expect(findKeysendWallets(album() as never)).toEqual([{ address: KEY, name: 'Insomniak', rows: 2 }]);
  });
  it('lists two different keys as two wallets, and swapping one leaves the other (one box each)', () => {
    const KEY2 = '03' + 'b'.repeat(64);
    const a = {
      ...createEmptyAlbum(),
      value: { type: 'lightning' as const, method: 'keysend', recipients: [node(KEY, 60), { ...node(KEY2, 38), name: 'Drummer' }, ...createSupportRecipients()] }
    };
    expect(findKeysendWallets(a as never)).toEqual([
      { address: KEY, name: 'Insomniak', rows: 1 }, { address: KEY2, name: 'Drummer', rows: 1 }
    ]);
    const next = moveKeysendToLightningAddress(a as never, KEY, 'me@getalby.com').value!;
    expect(next.recipients.map(r => [r.type, r.split])).toEqual([['lnaddress', 60], ['node', 38], ['lnaddress', 1], ['lnaddress', 1]]);
    expect(findKeysendWallets({ ...a, value: next } as never).map(w => w.name)).toEqual(['Drummer']);
  });
  it('ignores Lightning addresses, support rows, blank rows and a node-typed row that holds an address', () => {
    const a = {
      ...createEmptyAlbum(),
      value: { type: 'lightning' as const, method: 'keysend', recipients: [
        { name: 'A', address: 'a@getalby.com', split: 90, type: 'lnaddress' as const },
        { name: 'B', address: 'iamwiirdo@getalby.com', split: 5, type: 'node' as const },
        { name: 'C', address: '', split: 3, type: 'node' as const }, ...createSupportRecipients()
      ] }
    };
    expect(findKeysendWallets(a as never)).toEqual([]);
  });
  it('checks a Lightning address by its shape', () => {
    expect(isLightningAddress('me@getalby.com')).toBe(true);
    expect(isLightningAddress(' me@getalby.com ')).toBe(true);
    expect(['me@', '@getalby.com', 'me getalby.com', KEY, ''].some(isLightningAddress)).toBe(false);
  });
  it('swaps the key and its custom record for the address in the channel and in every track block, and keeps name and split', () => {
    const r = moveKeysendToLightningAddress(album() as never, KEY, 'me@getalby.com');
    const row = r.value?.recipients[0];
    expect(row).toMatchObject({ name: 'Insomniak', address: 'me@getalby.com', split: 98, type: 'lnaddress' });
    expect(row?.customKey).toBeUndefined();
    expect(row?.customValue).toBeUndefined();
    expect(r.value?.recipients.length).toBe(3);
  });
  it('sends a track back to inheriting when its block then equals the album block', () => {
    const r = moveKeysendToLightningAddress(album() as never, KEY, 'me@getalby.com');
    expect(r.tracks?.[0].overrideValue).toBe(false);
  });
  it('changes nothing for a key that is not there', () => {
    const r = moveKeysendToLightningAddress(album() as never, '02'.padEnd(66, 'a'), 'me@getalby.com');
    expect(r.value).toBeUndefined();
    expect(r.tracks).toBeUndefined();
  });
});

describe('the Save window in the move tour (Chad, 2026-12-06)', () => {
  it('offers only what a move needs: download, copy and Podcast Index. The artist hosts the XML (Chad, 2026-12-06)', () => {
    expect([...MOVE_SAVE_DESTINATIONS]).toEqual(['download', 'clipboard', 'podcastIndex']);
  });
  it('leaves out Host on MSP, Local Storage (the tour draft saves itself) and every Nostr option', () => {
    for (const gone of ['hosted', 'local', 'nostrMusic', 'nostr', 'blossom', 'nsite']) expect(MOVE_SAVE_DESTINATIONS).not.toContain(gone);
  });
});

describe('guards while the move checklist has open items (Chad, 2026-12-06)', () => {
  const check = (id: string, done: boolean) => ({ id, label: id, done }) as MoveCheck;
  it('counts an item as open until every chip is done', () => {
    expect(moveIssuesOpen([check('a', true), check('b', false)])).toBe(true);
    expect(moveIssuesOpen([check('a', true), check('b', true)])).toBe(false);
  });
  it('treats a feed with no checklist (self-hosted) as nothing open', () => {
    expect(moveIssuesOpen([])).toBe(false);
    expect(moveIssuesOpen(undefined)).toBe(false);
  });
  it('hides Submit to PodcastIndex while items are open and brings it back when they are done', () => {
    expect(moveSaveDestinations(true)).toEqual(['download', 'clipboard']);
    expect(moveSaveDestinations(false)).toEqual(['download', 'clipboard', 'podcastIndex']);
  });
});
