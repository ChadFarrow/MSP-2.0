// What the first bytes of a file say: how long an MP3 plays, how large a picture is.
// Pure. The bytes come from any host, so every read is checked against the length.

const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The length of the ID3v2 tag in front of the audio (it often holds the cover); 0 without one. */
export function id3Length(bytes: Uint8Array): number {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== 'ID3') return 0;
  const size = (bytes[6] & 0x7f) << 21 | (bytes[7] & 0x7f) << 14 | (bytes[8] & 0x7f) << 7 | (bytes[9] & 0x7f);
  return 10 + size + (bytes[5] & 0x10 ? 10 : 0);
}

const KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44100, 48000, 32000];

interface Frame { kbps: number; rate: number; samples: number; length: number; xingAt: number }

/** The MPEG audio Layer III frame that starts at `at`, or null. */
function frameAt(bytes: Uint8Array, at: number): Frame | null {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) return null;
  const version = bytes[at + 1] >> 3 & 3; // 3: MPEG-1, 2: MPEG-2, 0: MPEG-2.5
  const layer = bytes[at + 1] >> 1 & 3; // 1: Layer III
  const kbps = (version === 3 ? KBPS_V1 : KBPS_V2)[bytes[at + 2] >> 4];
  const baseRate = RATES[bytes[at + 2] >> 2 & 3];
  if (version === 1 || layer !== 1 || !kbps || !baseRate) return null;
  const rate = version === 3 ? baseRate : version === 2 ? baseRate / 2 : baseRate / 4;
  const samples = version === 3 ? 1152 : 576;
  const mono = bytes[at + 3] >> 6 === 3;
  return {
    kbps, rate, samples,
    length: Math.floor(samples / 8 * kbps * 1000 / rate) + (bytes[at + 2] >> 1 & 1),
    xingAt: at + 4 + (version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17))
  };
}

/** Frames in a row that must have one bit rate before the file counts as constant bit rate. */
const CBR_FRAMES = 8;
const MAX_SECONDS = 86_400;

/**
 * How long an MP3 plays, or null when these bytes do not say it. `audio` starts at the
 * first frame or a little before it; `audioBytes` is the size of all the audio.
 *
 * A Xing or Info header states the number of frames. Without one, the size gives the length
 * only when the bit rate is constant, so a file whose first frames differ is not guessed.
 */
export function mp3Seconds(audio: Uint8Array, audioBytes: number | null): number | null {
  // A real frame is followed by another one: 0xFF 0xE0 alone also stands in other data.
  let at = 0;
  let first: Frame | null = null;
  for (; at < audio.length - 4; at++) {
    first = frameAt(audio, at);
    if (first && frameAt(audio, at + first.length)?.rate === first.rate) break;
    first = null;
  }
  if (!first) return null;

  const plausible = (seconds: number) => (seconds > 0 && seconds <= MAX_SECONDS ? seconds : null);
  if (first.xingAt + 12 <= audio.length && ['Xing', 'Info'].includes(ascii(audio, first.xingAt, 4)) && audio[first.xingAt + 7] & 1) {
    return plausible(view(audio).getUint32(first.xingAt + 8) * first.samples / first.rate);
  }

  let next = at;
  for (let i = 0; i < CBR_FRAMES; i++) {
    const frame = frameAt(audio, next);
    if (frame?.kbps !== first.kbps || frame.rate !== first.rate) return null;
    next += frame.length;
  }
  return audioBytes === null ? null : plausible((audioBytes - at) * 8 / (first.kbps * 1000));
}

/** Width and height of a JPEG, PNG, GIF or WebP, or null when the bytes do not say it. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const data = view(bytes);
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  if (bytes.length < 30) return null;

  if (data.getUint32(0) === 0x89504e47) return size(data.getUint32(16), data.getUint32(20));
  if (ascii(bytes, 0, 4) === 'GIF8') return size(data.getUint16(6, true), data.getUint16(8, true));
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const uint24 = (at: number) => data.getUint16(at, true) | bytes[at + 2] << 16;
    switch (ascii(bytes, 12, 4)) {
      case 'VP8X': return size(uint24(24) + 1, uint24(27) + 1);
      case 'VP8 ': return size(data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff);
      case 'VP8L': {
        const bits = data.getUint32(21, true);
        return size((bits & 0x3fff) + 1, (bits >>> 14 & 0x3fff) + 1);
      }
    }
    return null;
  }
  if (data.getUint16(0) !== 0xffd8) return null;

  // JPEG: a list of segments; the frame header (SOF) has the size, after any EXIF or ICC data.
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrameHeader) return size(data.getUint16(at + 7), data.getUint16(at + 5));
    // 0xff before a marker is padding; every other segment states its length.
    at += marker === 0xff ? 1 : 2 + data.getUint16(at + 2);
  }
  return null;
}
