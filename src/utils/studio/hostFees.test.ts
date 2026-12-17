import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createEmptyAlbum, createEmptyTrack } from '../../types/feed';
import type { Album, ValueRecipient } from '../../types/feed';
import { parseRssFeed } from '../xmlParser';
import { describeFee, findHostFees, leaveOutHostFees } from './hostFees';

const artist: ValueRecipient = { name: 'Sara Jade', address: 'sarajademusic@strike.me', split: 90, type: 'lnaddress' };
const wavlakeFee: ValueRecipient = { name: 'Wavlake', address: 'wavlake@wavlake.com', split: 10, type: 'lnaddress' };

function albumWith(recipients: ValueRecipient[], trackRecipients?: ValueRecipient[][]): Album {
  const album = createEmptyAlbum();
  album.value = { type: 'lightning', method: 'keysend', recipients };
  album.tracks = (trackRecipients ?? []).map((list, i) => ({
    ...createEmptyTrack(i + 1),
    id: `t${i + 1}`,
    overrideValue: true,
    value: { type: 'lightning', method: 'keysend', recipients: list },
  }));
  return album;
}

describe('findHostFees', () => {
  it('names the Wavlake fee row with its share', () => {
    const fees = findHostFees(albumWith([artist, wavlakeFee], [[{ ...artist, split: 95 }, { ...wavlakeFee, split: 5 }]]));
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ host: 'Wavlake', inAlbum: true, trackIds: ['t1'] });
    expect(describeFee(fees[0])).toBe('Wavlake fee, 5–10 %');
  });

  it('finds Fountain and Epoch rows, and a row the feed marks as a fee', () => {
    const fees = findHostFees(
      albumWith([
        artist,
        { name: 'Boostbot', address: 'boostbot@fountain.fm', split: 5, type: 'lnaddress' },
        { name: 'Epoch Radio Hosting', address: 'epochhosting@epochwallet.xyz', split: 8, type: 'lnaddress' },
        { name: 'App fee', address: 'fee@example.com', split: 1, type: 'lnaddress', fee: true },
      ])
    );
    expect(fees.map(f => f.host)).toEqual(['Fountain', 'Epoch Radio', 'App fee']);
  });

  it('never takes the artist\'s own "via Wavlake" row for a fee (real Wavlake feed)', () => {
    const xml = readFileSync(new URL('../../test/feed-corpus/wavlake-music-kyndell.xml', import.meta.url), 'utf8');
    expect(findHostFees(parseRssFeed(xml))).toEqual([]);
  });

  it('ignores a track block the track does not use', () => {
    const album = albumWith([artist], [[wavlakeFee]]);
    album.tracks[0].overrideValue = false;
    expect(findHostFees(album)).toEqual([]);
  });
});

describe('leaveOutHostFees', () => {
  it('removes the fee row from the album and every track block', () => {
    const album = albumWith([artist, wavlakeFee], [[{ ...artist }, { ...wavlakeFee }], [{ ...artist }]]);
    const { album: next, keptBlocks } = leaveOutHostFees(album);
    expect(keptBlocks).toBe(0);
    expect(next.value.recipients).toEqual([artist]);
    expect(next.tracks[0].value?.recipients).toEqual([artist]);
    expect(next.tracks[1]).toBe(album.tracks[1]);
    expect(findHostFees(next)).toEqual([]);
  });

  it('never leaves a block with no one to pay', () => {
    const album = albumWith([wavlakeFee]);
    const { album: next, keptBlocks } = leaveOutHostFees(album);
    expect(keptBlocks).toBe(1);
    expect(next.value.recipients).toEqual([wavlakeFee]);
  });
});
