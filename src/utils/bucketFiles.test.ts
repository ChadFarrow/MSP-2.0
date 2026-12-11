import { describe, expect, it } from 'vitest';
import { feedKey } from './bucketHost';
import { PUBLISHER_FEED_KEY } from './bucketPublisher';
import {
  albumSlug,
  contentCodedName,
  fileKind,
  isJunkFile,
  isValidSlug,
  mimeForFile,
  naturalCompare,
  parseTargetValue,
  planFiles,
  retarget,
  safeStem,
  sha256OfBlob,
  targetValue,
  titleFromFileName,
} from './bucketFiles';

const file = (name: string, bytes = 10) => new File([new Uint8Array(bytes)], name);
const pick = (path: string, bytes = 10) => ({ file: file(path.split('/').pop()!, bytes), path });

describe('safeStem and names', () => {
  it('drops accents, case and punctuation; NFC and NFD give one name', () => {
    expect(safeStem('Café Song (Final Master)')).toBe('cafe-song-final-master');
    expect(safeStem('Café Song')).toBe(safeStem('Café Song'));
    expect(safeStem('  --Hello__World--  ')).toBe('hello-world');
  });

  it('returns empty for a name with no Latin letters, and cuts at 60 characters without a trailing dash', () => {
    expect(safeStem('日本語')).toBe('');
    const long = safeStem('a'.repeat(59) + ' b');
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith('-')).toBe(false);
  });

  it('adds the content code before the extension', () => {
    const hash = '4be2a91c' + '0'.repeat(56);
    expect(contentCodedName('Café Song (Final Master).MP3', hash, 'track-1')).toBe('cafe-song-final-master.4be2a91c.mp3');
    expect(contentCodedName('日本語.mp3', hash, 'track-3')).toBe('track-3.4be2a91c.mp3');
  });

  it('makes a folder name from the album title', () => {
    expect(albumSlug('My Album!')).toBe('my-album');
    expect(albumSlug('')).toBe('album');
    expect(isValidSlug('my-album')).toBe(true);
    expect(isValidSlug('My Album')).toBe(false);
    expect(isValidSlug('-x')).toBe(false);
    expect(isValidSlug('../x')).toBe(false);
  });

  it('keeps the artist feed file name away from every album folder', () => {
    // An album feed is "<slug>.xml" at the bucket root, next to the artist feed.
    expect(feedKey(albumSlug('Publisher'))).not.toBe(PUBLISHER_FEED_KEY);
    expect(albumSlug('Publisher')).toBe('publisher-album');
    expect(isValidSlug(PUBLISHER_FEED_KEY.replace(/\.xml$/, ''))).toBe(false);
    expect(isValidSlug('publisher-album')).toBe(true);
  });
});

describe('fileKind and mimeForFile', () => {
  it('knows audio and images by extension, and refuses SVG', () => {
    expect(fileKind('a.MP3')).toBe('audio');
    expect(fileKind('a.flac')).toBe('audio');
    expect(fileKind('cover.JPG')).toBe('image');
    expect(fileKind('logo.svg')).toBe('other');
    expect(fileKind('notes.txt')).toBe('other');
    expect(mimeForFile('a.mp3')).toBe('audio/mpeg');
    expect(mimeForFile('a.m4a')).toBe('audio/x-m4a');
    expect(mimeForFile('cover.png')).toBe('image/png');
    expect(mimeForFile('cover.jpeg')).toBe('image/jpeg');
  });

  it('leaves out folder junk', () => {
    expect(isJunkFile('Album/.DS_Store')).toBe(true);
    expect(isJunkFile('Album/Thumbs.db')).toBe(true);
    expect(isJunkFile('__MACOSX/Album/x.mp3')).toBe(true);
    expect(isJunkFile('Album/01 Song.mp3')).toBe(false);
  });
});

describe('naturalCompare and titleFromFileName', () => {
  it('puts 2 before 10', () => {
    const names = ['10 Ten.mp3', '2 Two.mp3', '1 One.mp3'];
    expect([...names].sort(naturalCompare)).toEqual(['1 One.mp3', '2 Two.mp3', '10 Ten.mp3']);
  });

  it('strips a leading track number and the extension', () => {
    expect(titleFromFileName('01 - First Song.mp3')).toBe('First Song');
    expect(titleFromFileName('1. First Song.mp3')).toBe('First Song');
    expect(titleFromFileName('Track 03_Third_Song.wav')).toBe('Third Song');
    expect(titleFromFileName('Album/02 Second.mp3')).toBe('Second');
    expect(titleFromFileName('1999.mp3')).toBe('1999');
    expect(titleFromFileName('Intro.mp3')).toBe('Intro');
  });
});

describe('planFiles', () => {
  it('orders audio by name and fills the tracks in order, extra files become new tracks', () => {
    const rows = planFiles(
      [pick('Album/10 Ten.mp3'), pick('Album/2 Two.mp3'), pick('Album/1 One.mp3'), pick('Album/.DS_Store'), pick('Album/cover.jpg'), pick('Album/notes.txt')],
      [{ id: 't1' }, { id: 't2' }]
    );
    expect(rows.map(r => r.path)).toEqual(['Album/1 One.mp3', 'Album/2 Two.mp3', 'Album/10 Ten.mp3', 'Album/cover.jpg', 'Album/notes.txt']);
    expect(rows.map(r => targetValue(r.target))).toEqual(['track:t1', 'track:t2', 'new-track', 'album-art', 'skip']);
  });

  it('takes an image named like a cover as the album art, and an image named like a song as its art', () => {
    const rows = planFiles([pick('a/01 Song.mp3'), pick('a/01 Song.png'), pick('a/zz.jpg'), pick('a/Front.jpg')], [{ id: 't1' }]);
    const byPath = Object.fromEntries(rows.map(r => [r.path, r.target]));
    expect(byPath['a/Front.jpg']).toEqual({ type: 'album-art' });
    expect(byPath['a/01 Song.png']).toEqual({ type: 'track-art', audioRowId: rows.find(r => r.path === 'a/01 Song.mp3')!.id });
    expect(byPath['a/zz.jpg']).toEqual({ type: 'skip' });
  });

  it('uses the first image as the album art when none is named like a cover', () => {
    const rows = planFiles([pick('song.mp3'), pick('b.png'), pick('a.png')], [{ id: 't1' }]);
    expect(rows.find(r => r.path === 'a.png')!.target).toEqual({ type: 'album-art' });
  });

  it('skips empty files', () => {
    expect(planFiles([pick('song.mp3', 0)], [{ id: 't1' }])).toEqual([]);
  });
});

describe('retarget', () => {
  it('keeps one file per track and one album art', () => {
    const rows = planFiles([pick('1.mp3'), pick('2.mp3'), pick('a.png'), pick('b.png')], [{ id: 't1' }, { id: 't2' }]);
    const moved = retarget(rows, rows[1].id, { type: 'track', trackId: 't1' });
    expect(moved.map(r => targetValue(r.target)).slice(0, 2)).toEqual(['new-track', 'track:t1']);
    const art = retarget(rows, rows[3].id, { type: 'album-art' });
    expect(art.filter(r => r.target.type === 'album-art').map(r => r.path)).toEqual(['b.png']);
  });

  it('round-trips select values', () => {
    for (const value of ['track:abc', 'art:row-1', 'new-track', 'album-art', 'skip']) {
      expect(targetValue(parseTargetValue(value))).toBe(value);
    }
    expect(parseTargetValue('nonsense')).toEqual({ type: 'skip' });
  });
});

describe('sha256OfBlob', () => {
  it('matches a known vector and reports progress', async () => {
    let last = 0;
    const hex = await sha256OfBlob(new Blob(['abc']), done => { last = done; });
    expect(hex).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(last).toBe(3);
  });

  it('hashes a multi-chunk blob the same as WebCrypto', async () => {
    const bytes = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
    const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    expect(await sha256OfBlob(new Blob([bytes]))).toBe(expected);
  });
});
