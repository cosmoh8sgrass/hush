/**
 * Byte-level helpers. Files can exceed 100 MB, so nothing here turns the whole
 * file into strings: lines are located with indexOf on the Uint8Array and numbers
 * are parsed straight from the bytes.
 */

export const LF = 10;
export const CR = 13;
export const SPACE = 32;
export const TAB = 9;
export const SEMICOLON = 59;

const decoder = new TextDecoder('utf-8');

export function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

export function decode(src: Uint8Array, start: number, end: number): string {
  return decoder.decode(src.subarray(start, end));
}

export function startsWith(src: Uint8Array, at: number, end: number, pattern: Uint8Array): boolean {
  const n = pattern.length;
  if (at + n > end) return false;
  for (let i = 0; i < n; i++) {
    if (src[at + i] !== pattern[i]) return false;
  }
  return true;
}

/** True when the trimmed range [at, end) is exactly `pattern`. */
export function equalsTrimmed(src: Uint8Array, at: number, end: number, pattern: Uint8Array): boolean {
  if (!startsWith(src, at, end, pattern)) return false;
  for (let i = at + pattern.length; i < end; i++) {
    const c = src[i];
    if (c !== SPACE && c !== TAB) return false;
  }
  return true;
}

// Dividing an exactly representable integer mantissa by an exactly representable
// power of ten yields the correctly rounded double, which is what Python's float()
// (and so the firmware) produces for the same text. Exact up to 10^22.
const POW10: number[] = [];
for (let i = 0, p = 1; i <= 22; i++, p *= 10) POW10.push(p);

/**
 * Parse a plain decimal number (`-12.5`, `.65`, `+3`) from bytes [start, end).
 * Leading and trailing blanks are ignored. Returns NaN when the range does not
 * hold exactly one number. Exponents are not accepted: in traditional G-code an
 * `E` starts the next parameter.
 */
export function parseNumber(src: Uint8Array, start: number, end: number): number {
  let i = start;
  while (i < end && (src[i] === SPACE || src[i] === TAB)) i++;
  let stop = end;
  while (stop > i && (src[stop - 1] === SPACE || src[stop - 1] === TAB || src[stop - 1] === CR)) stop--;
  if (i >= stop) return NaN;
  let negative = false;
  const sign = src[i];
  if (sign === 45) {
    negative = true;
    i++;
  } else if (sign === 43) {
    i++;
  }
  let mantissa = 0;
  let digits = 0;
  let fraction = 0;
  let seenDot = false;
  const first = i;
  for (; i < stop; i++) {
    const c = src[i] as number;
    if (c >= 48 && c <= 57) {
      mantissa = mantissa * 10 + (c - 48);
      digits++;
      if (seenDot) fraction++;
    } else if (c === 46 && !seenDot) {
      seenDot = true;
    } else {
      return NaN;
    }
  }
  if (digits === 0) return NaN;
  if (digits > 15 || fraction > 22) {
    // Beyond the exact range of the fast path; rare enough to pay for a string.
    const value = Number(decode(src, first, stop));
    return negative ? -value : value;
  }
  const value = fraction === 0 ? mantissa : mantissa / (POW10[fraction] as number);
  return negative ? -value : value;
}

/** Parse a non-negative integer; returns -1 when [start, end) is not all digits. */
export function parseUint(src: Uint8Array, start: number, end: number): number {
  if (start >= end) return -1;
  let value = 0;
  for (let i = start; i < end; i++) {
    const c = src[i] as number;
    if (c < 48 || c > 57) return -1;
    value = value * 10 + (c - 48);
  }
  return value;
}

/** Offset of the line feed that ends the line starting at `from`, or `limit` when there is none. */
export function lineEnd(src: Uint8Array, from: number, limit: number): number {
  const at = src.indexOf(LF, from);
  return at < 0 || at > limit ? limit : at;
}
