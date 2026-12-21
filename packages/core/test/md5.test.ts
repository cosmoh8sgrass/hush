import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { md5, md5Hex } from '../src/md5.js';
import { bytes } from './fixtures.js';

function reference(data: Uint8Array): string {
  return createHash('md5').update(data).digest('hex');
}

describe('md5', () => {
  // The test suite of RFC 1321, appendix A.5, and two more well-known digests.
  const vectors: Array<[string, string]> = [
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 'd174ab98d277d9f5a5611c2c9f419d9f'],
    ['12345678901234567890123456789012345678901234567890123456789012345678901234567890', '57edf4a22be3c955ac49da2e2107b67a'],
    ['The quick brown fox jumps over the lazy dog', '9e107d9d372bb6826bd81d3542a419d6'],
  ];

  for (const [input, digest] of vectors) {
    it(`digests "${input.length > 20 ? `${input.slice(0, 20)}...` : input}"`, () => {
      expect(md5Hex(bytes(input))).toBe(digest);
    });
  }

  it('digests a million times "a"', () => {
    expect(md5Hex(new Uint8Array(1_000_000).fill(97))).toBe('7707d6ae4e027c70eea2a935c2296f21');
  });

  it('writes upper-case hex on request, as the .md5 member of a 3MF needs', () => {
    expect(md5Hex(bytes('abc'), true)).toBe('900150983CD24FB0D6963F7D28E17F72');
    expect(md5Hex(new Uint8Array(0), true)).toBe('D41D8CD98F00B204E9800998ECF8427E');
  });

  it('returns the 16 raw bytes', () => {
    const raw = md5(bytes('abc'));
    expect(raw).toHaveLength(16);
    expect(Array.from(raw.subarray(0, 4))).toEqual([0x90, 0x01, 0x50, 0x98]);
  });

  it('pads correctly at every length around the 64-byte block boundaries', () => {
    for (let length = 0; length <= 200; length++) {
      const data = new Uint8Array(length);
      for (let i = 0; i < length; i++) data[i] = (i * 31 + length) & 0xff;
      expect(md5Hex(data), `length ${length}`).toBe(reference(data));
    }
  });

  it('digests a multi-megabyte buffer', () => {
    const data = new Uint8Array(5 * 1024 * 1024 + 123);
    let seed = 0x2545f491;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      data[i] = seed >>> 24;
    }
    expect(md5Hex(data)).toBe(reference(data));
  });

  it('reads a view into a larger buffer, not the buffer around it', () => {
    const whole = new Uint8Array(300).map((_, i) => i & 0xff);
    const view = whole.subarray(37, 37 + 150);
    expect(md5Hex(view)).toBe(reference(view));
  });
});
