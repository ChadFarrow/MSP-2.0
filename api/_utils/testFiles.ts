// Test-only. The first bytes of audio and picture files, made here so that no binary file
// is in the repo and no test needs another host.

/** One MPEG-1 Layer III frame, stereo, 44100 Hz. 0x90: 128 kbit/s; 0xa0: 160 kbit/s. */
export function mp3Frame(rateByte = 0x90): Uint8Array {
  const kbps = rateByte === 0x90 ? 128 : 160;
  const frame = new Uint8Array(Math.floor(144 * kbps * 1000 / 44100));
  frame.set([0xff, 0xfb, rateByte, 0x00]);
  return frame;
}

export function cbrFrames(count: number): Uint8Array {
  const frame = mp3Frame();
  const all = new Uint8Array(frame.length * count);
  for (let i = 0; i < count; i++) all.set(frame, i * frame.length);
  return all;
}

export function xingFrame(frames: number, name = 'Xing'): Uint8Array {
  const frame = mp3Frame();
  frame.set(new TextEncoder().encode(name), 36);
  new DataView(frame.buffer).setUint32(40, 1); // flags: the frame count follows
  new DataView(frame.buffer).setUint32(44, frames);
  return frame;
}

/** An ID3v2 tag with `size` bytes in it, as a cover makes it. */
export function id3Tag(size: number): Uint8Array {
  const tag = new Uint8Array(10 + size);
  tag.set([0x49, 0x44, 0x33, 4, 0, 0, size >> 21 & 0x7f, size >> 14 & 0x7f, size >> 7 & 0x7f, size & 0x7f]);
  return tag;
}

export function png(width: number, height: number): Uint8Array {
  const file = new Uint8Array(64);
  file.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(file.buffer).setUint32(16, width);
  new DataView(file.buffer).setUint32(20, height);
  return file;
}

export function jpeg(width: number, height: number, exifBytes = 20): Uint8Array {
  const file = new Uint8Array(2 + 2 + exifBytes + 40);
  const data = new DataView(file.buffer);
  data.setUint16(0, 0xffd8);
  data.setUint16(2, 0xffe1);
  data.setUint16(4, exifBytes);
  const frame = 4 + exifBytes;
  data.setUint16(frame, 0xffc0);
  data.setUint16(frame + 2, 17);
  data.setUint16(frame + 5, height);
  data.setUint16(frame + 7, width);
  return file;
}
