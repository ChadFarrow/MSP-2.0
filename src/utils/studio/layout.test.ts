import { describe, expect, it } from 'vitest';
import {
  audioFileName,
  coverFileName,
  detectLayout,
  extensionFor,
  feedFilePath,
  folderName,
  releaseFolderPath,
  replacedFilePath,
  uniqueName,
} from './layout';
import { planAddedFiles, titleFromFileName } from './addTracks';

describe('folderName', () => {
  it('makes a short lower-case name', () => {
    expect(folderName('Sara Jade')).toBe('sara-jade');
    expect(folderName('My Album!!')).toBe('my-album');
    expect(folderName('Café Noir')).toBe('cafe-noir');
    expect(folderName('Rock & Roll')).toBe('rock-and-roll');
    expect(folderName('  ---  ')).toBe('untitled');
    expect(folderName('日本', 'artist')).toBe('artist');
  });

  it('keeps a long title to 60 characters with no trailing dash', () => {
    const name = folderName('a '.repeat(80));
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name.endsWith('-')).toBe(false);
  });
});

describe('short file names', () => {
  it('names a song by its place and title', () => {
    expect(audioFileName(1, 'First Song', 'mp3')).toBe('01-first-song.mp3');
    expect(audioFileName(12, 'Twelve', 'flac')).toBe('12-twelve.flac');
    expect(audioFileName(3, '', 'mp3')).toBe('03-track.mp3');
  });

  it('names the cover cover.<ext>, with jpeg as jpg', () => {
    expect(coverFileName(extensionFor('Front.JPEG', 'image/jpeg'))).toBe('cover.jpg');
    expect(coverFileName(extensionFor('art', 'image/png'))).toBe('cover.png');
  });
});

describe('layout paths', () => {
  it('puts the feed of a release inside its own folder', () => {
    expect(feedFilePath('artist', 'sara-jade', 'my-album')).toBe('sara-jade/my-album/my-album.xml');
    expect(feedFilePath('release', 'sara-jade', 'my-album')).toBe('my-album/my-album.xml');
    expect(releaseFolderPath('artist', 'sara-jade', 'my-album')).toBe('sara-jade/my-album');
  });

  it('keeps a replaced file in the folder of the file it replaces', () => {
    expect(replacedFilePath('old-artist/old-album/cover.png', 'cover.jpg')).toBe('old-artist/old-album/cover.jpg');
  });

  it('gives a second file of the same name a number', () => {
    expect(uniqueName('a/01-x.mp3', new Set(['a/01-x.mp3', 'a/01-x-2.mp3']))).toBe('a/01-x-3.mp3');
  });
});

describe('detectLayout', () => {
  it('finds the artist, then release layout', () => {
    expect(detectLayout(['a/one/one.xml', 'b/two/two.xml']).layout).toBe('artist');
  });
  it('finds the release-only layout', () => {
    expect(detectLayout(['one/one.xml']).layout).toBe('release');
  });
  it('finds feeds in the top folder, a mix, and nothing', () => {
    expect(detectLayout(['one.xml', 'two.xml']).layout).toBe('flat');
    expect(detectLayout(['one.xml', 'a/two/two.xml']).layout).toBe('mixed');
    expect(detectLayout(['a/b/feed.xml']).layout).toBe('mixed');
    expect(detectLayout([]).layout).toBe('none');
  });
});

describe('planAddedFiles', () => {
  const file = (name: string, type = '', size = 100) => ({ name, type, size });

  it('takes songs in name order, maps them to tracks and names them short', () => {
    const plan = planAddedFiles(
      [file('10 - Ten.mp3', 'audio/mpeg'), file('2 - Two.mp3', 'audio/mpeg'), file('cover.jpeg', 'image/jpeg')],
      [{ id: 't1', title: 'The Second' }],
      'sara-jade/my-album'
    );
    const audio = plan.filter(p => p.role === 'audio');
    expect(audio).toEqual([
      { fileIndex: 0, role: 'audio', trackId: null, title: 'Ten', position: 2, path: 'sara-jade/my-album/02-ten.mp3', replaces: false },
      { fileIndex: 1, role: 'audio', trackId: 't1', title: 'The Second', position: 1, path: 'sara-jade/my-album/01-the-second.mp3', replaces: false },
    ]);
    expect(plan.find(p => p.role === 'cover')).toMatchObject({ fileIndex: 2, path: 'sara-jade/my-album/cover.jpg' });
  });

  it('skips junk and a second image, and picks the cover by name', () => {
    const plan = planAddedFiles(
      [file('.DS_Store'), file('back.png', 'image/png'), file('Front.png', 'image/png'), file('notes.txt', 'text/plain'), file('empty.mp3', 'audio/mpeg', 0)],
      [],
      'r'
    );
    expect(plan.find(p => p.role === 'cover')).toMatchObject({ fileIndex: 2, path: 'r/cover.png' });
    expect(plan.filter(p => p.role === 'skip').map(p => p.fileIndex)).toEqual([0, 1, 3, 4]);
  });

  it('keeps the name of a file that is on the host already', () => {
    const placed = [
      { path: 'old/place/01-old-name.mp3', role: 'audio' as const, trackId: 't1' },
      { path: 'old/place/cover.png', role: 'image' as const },
    ];
    const plan = planAddedFiles([file('new.mp3', 'audio/mpeg'), file('cover.jpg', 'image/jpeg')], [{ id: 't1', title: 'New Title' }], 'a/b', placed);
    expect(plan[0]).toMatchObject({ role: 'audio', path: 'old/place/01-old-name.mp3', replaces: true });
    expect(plan[1]).toMatchObject({ role: 'cover', path: 'old/place/cover.jpg', replaces: true });
  });

  it('puts a replacement with another extension in the same folder', () => {
    const placed = [{ path: 'old/place/01-old-name.mp3', role: 'audio' as const, trackId: 't1' }];
    const plan = planAddedFiles([file('new.flac', 'audio/flac')], [{ id: 't1', title: 'New Title' }], 'a/b', placed);
    expect(plan[0]).toMatchObject({ path: 'old/place/01-new-title.flac', replaces: true });
  });

  it('reads a title from a file name', () => {
    expect(titleFromFileName('03 - First Song.wav')).toBe('First Song');
    expect(titleFromFileName('07_my_song.mp3')).toBe('my song');
    expect(titleFromFileName('Intro.mp3')).toBe('Intro');
  });
});

describe('planAddedFiles with known tracks (a copy from the old address)', () => {
  it('keeps each copied file on its own track, whatever the order of names', () => {
    const plan = planAddedFiles(
      [{ name: 'zzz.mp3', type: 'audio/mpeg', size: 5 }, { name: 'aaa.mp3', type: 'audio/mpeg', size: 5 }],
      [{ id: 't1', title: 'One' }, { id: 't2', title: 'Two' }, { id: 't3', title: 'Three' }],
      'r',
      [],
      new Map([[0, 't3'], [1, 't2']])
    );
    expect(plan.map(p => (p.role === 'audio' ? `${p.trackId}:${p.path}` : ''))).toEqual(['t3:r/03-three.mp3', 't2:r/02-two.mp3']);
  });
});
