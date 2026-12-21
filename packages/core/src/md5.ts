/**
 * MD5 (RFC 1321), written out here because `core` may depend on nothing but `fflate`.
 * It is used only as the checksum the U1 firmware compares against a `.gcode.3mf`
 * plate, never for security.
 */

// floor(2^32 * abs(sin(i + 1))), RFC 1321 section 3.4.
const K = new Int32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);

// Per-round left rotations, RFC 1321 section 3.4.
const S = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]);

function compress(state: Int32Array, data: Uint8Array, offset: number, w: Int32Array): void {
  for (let j = 0, o = offset; j < 16; j++, o += 4) {
    w[j] = (data[o] as number) | ((data[o + 1] as number) << 8) | ((data[o + 2] as number) << 16) | ((data[o + 3] as number) << 24);
  }
  let a = state[0] as number;
  let b = state[1] as number;
  let c = state[2] as number;
  let d = state[3] as number;
  for (let i = 0; i < 64; i++) {
    let f: number;
    let g: number;
    if (i < 16) {
      f = (b & c) | (~b & d);
      g = i;
    } else if (i < 32) {
      f = (d & b) | (~d & c);
      g = (5 * i + 1) & 15;
    } else if (i < 48) {
      f = b ^ c ^ d;
      g = (3 * i + 5) & 15;
    } else {
      f = c ^ (b | ~d);
      g = (7 * i) & 15;
    }
    const x = (a + f + (K[i] as number) + (w[g] as number)) | 0;
    const s = S[i] as number;
    a = d;
    d = c;
    c = b;
    b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
  }
  state[0] = ((state[0] as number) + a) | 0;
  state[1] = ((state[1] as number) + b) | 0;
  state[2] = ((state[2] as number) + c) | 0;
  state[3] = ((state[3] as number) + d) | 0;
}

/** The 16-byte MD5 digest of `data`. */
export function md5(data: Uint8Array): Uint8Array {
  const state = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]);
  const w = new Int32Array(16);
  const n = data.length;
  const whole = n - (n % 64);
  for (let o = 0; o < whole; o += 64) compress(state, data, o, w);

  // Padding: 0x80, zeros, then the length in bits as a 64-bit little-endian integer.
  const rest = n - whole;
  const tail = new Uint8Array(rest < 56 ? 64 : 128);
  tail.set(data.subarray(whole));
  tail[rest] = 0x80;
  const at = tail.length - 8;
  const low = (n << 3) >>> 0;
  const high = Math.floor(n / 0x20000000);
  for (let i = 0; i < 4; i++) {
    tail[at + i] = (low >>> (8 * i)) & 0xff;
    tail[at + 4 + i] = (high >>> (8 * i)) & 0xff;
  }
  for (let o = 0; o < tail.length; o += 64) compress(state, tail, o, w);

  const out = new Uint8Array(16);
  for (let i = 0; i < 4; i++) {
    const v = state[i] as number;
    out[i * 4] = v & 0xff;
    out[i * 4 + 1] = (v >>> 8) & 0xff;
    out[i * 4 + 2] = (v >>> 16) & 0xff;
    out[i * 4 + 3] = (v >>> 24) & 0xff;
  }
  return out;
}

const HEX_LOWER = '0123456789abcdef';
const HEX_UPPER = '0123456789ABCDEF';

/** MD5 as 32 hex characters; upper case is what a `.gcode.3mf` `.md5` member holds. */
export function md5Hex(data: Uint8Array, upperCase = false): string {
  const digits = upperCase ? HEX_UPPER : HEX_LOWER;
  const digest = md5(data);
  let out = '';
  for (let i = 0; i < 16; i++) {
    const v = digest[i] as number;
    out += digits[v >> 4] as string;
    out += digits[v & 15] as string;
  }
  return out;
}
