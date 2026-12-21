import { describe, expect, it } from 'vitest';
import { id3Length, imageSize, mp3Seconds } from './fileFacts';
import { cbrFrames, id3Tag, jpeg, mp3Frame, png, xingFrame } from './testFiles';

const bytes = (...parts: (Uint8Array | number[])[]) => new Uint8Array(parts.flatMap(part => [...part]));

describe('mp3Seconds', () => {
  it('reads the number of frames from a Xing or Info header', () => {
    // 1152 samples a frame at 44100 Hz.
    expect(mp3Seconds(bytes(xingFrame(10_000), cbrFrames(3)), null)).toBeCloseTo(261.22, 1);
    expect(mp3Seconds(bytes(xingFrame(10_000, 'Info'), cbrFrames(3)), 5_000_000)).toBeCloseTo(261.22, 1);
  });

  it('takes the size of the file when the bit rate is constant', () => {
    // 128 kbit/s: 16,000 bytes a second.
    expect(mp3Seconds(cbrFrames(12), 3_200_000)).toBeCloseTo(200, 1);
    expect(mp3Seconds(cbrFrames(12), null)).toBeNull();
  });

  it('starts at the first real frame, not at bytes that look like one', () => {
    expect(mp3Seconds(bytes([0, 0xff, 0xfb, 0x90, 0, 0, 7], cbrFrames(12)), 3_200_007)).toBeCloseTo(200, 1);
  });

  it('does not guess the length of a file with a variable bit rate', () => {
    expect(mp3Seconds(bytes(cbrFrames(4), mp3Frame(0xa0), cbrFrames(8)), 3_200_000)).toBeNull();
  });

  it.each([
    ['nothing', new Uint8Array()],
    ['text', new TextEncoder().encode('<!doctype html>'.repeat(200))],
    ['only 0xff', new Uint8Array(4096).fill(0xff)],
    ['too few frames', cbrFrames(3)],
    ['a frame count of zero', bytes(xingFrame(0), cbrFrames(3))],
    ['a frame count of weeks', bytes(xingFrame(0xffffffff), cbrFrames(3))],
    ['a cut Xing header', xingFrame(10).subarray(0, 41)]
  ])('says nothing about %s', (_name, input) => {
    expect(mp3Seconds(input, 3_200_000)).toBeNull();
  });
});

describe('id3Length', () => {
  it('is the length of the tag with its header, and 0 without one', () => {
    expect(id3Length(id3Tag(300_000))).toBe(300_010);
    expect(id3Length(cbrFrames(1))).toBe(0);
    expect(id3Length(new Uint8Array([0x49, 0x44, 0x33]))).toBe(0);
  });
});

describe('imageSize', () => {
  const ascii = (text: string) => [...new TextEncoder().encode(text)];
  const webp = (kind: string, data: number[]) => bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBP'), ascii(kind), [0, 0, 0, 0], data, Array(20).fill(0));

  it.each([
    ['PNG', png(3000, 1400), 3000, 1400],
    ['JPEG', jpeg(1600, 900), 1600, 900],
    ['JPEG with much EXIF data', jpeg(1600, 900, 60_000), 1600, 900],
    ['GIF', bytes(ascii('GIF89a'), [0x20, 0x03, 0x58, 0x02], Array(30).fill(0)), 800, 600],
    ['WebP, extended', webp('VP8X', [0, 0, 0, 0, 0xb7, 0x0b, 0, 0x77, 0x05, 0]), 3000, 1400],
    ['WebP, lossy', webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0xb8, 0x0b, 0x78, 0x05]), 3000, 1400],
    ['WebP, lossless', webp('VP8L', [0x2f, 0xb7, 0xcb, 0x5d, 0x01]), 3000, 1400]
  ])('reads a %s', (_name, input, width, height) => {
    expect(imageSize(input)).toEqual({ width, height });
  });

  it.each([
    ['nothing', new Uint8Array()],
    ['text', new TextEncoder().encode('<!doctype html><title>Not found</title>')],
    ['a cut JPEG', jpeg(1600, 900, 60_000).subarray(0, 5000)],
    ['a JPEG with no end of padding', bytes([0xff, 0xd8], Array(200).fill(0xff))],
    ['a JPEG with a segment of no length', bytes([0xff, 0xd8, 0xff, 0xe1, 0, 0], Array(40).fill(0))]
  ])('says nothing about %s', (_name, input) => {
    expect(imageSize(input)).toBeNull();
  });
});
