/**
 * Byte-level reader for the handful of G-code lines Hush cares about.
 *
 * It works on offsets into the file's bytes and allocates nothing per line, because
 * files can exceed 100 MB. The parsing rules follow the firmware's own
 * (`klippy/gcode.py`): everything after the first `;` is a comment, classic commands
 * are a letter and a number followed by letter/value words, extended commands are a
 * name followed by `KEY=value` words, and letters are case-insensitive.
 */

export const LF = 10;
export const CR = 13;
const SP = 32;
const TAB = 9;
const SEMI = 59;
const HASH = 35;
const STAR = 42;
const EQ = 61;

// Line kinds.
export const K_OTHER = 0; // a G/M code Hush has no interest in
export const K_BLANK = 1;
export const K_COMMENT = 2;
export const K_TYPE = 3; // ;TYPE:<feature>
export const K_MOVE = 4; // G0 G1 G2 G3
export const K_LIMIT = 5; // SET_VELOCITY_LIMIT
export const K_M204 = 6;
export const K_M106 = 7;
export const K_M107 = 8;
export const K_TOOL = 9; // T<n>
export const K_PREEXTRUDE = 10; // SM_PRINT_PREEXTRUDE_FILAMENT
export const K_PRINT_END = 11;
export const K_G90 = 12;
export const K_G91 = 13;
export const K_M82 = 14;
export const K_M83 = 15;
export const K_G92 = 16;
export const K_G28 = 17;
export const K_ZACCEL = 18; // SET_MAX_Z_ACCEL
export const K_ZVEL = 19; // SET_MAX_Z_VELOCITY
export const K_MACRO = 20; // any other extended command; it may move the head
export const K_M73 = 21; // progress: P percent done, R minutes left
export const K_COVER = 22; // SET_PURIFIER_MODE: the fans of the top cover

// Bits of `axes` on a move line.
export const AX_X = 1;
export const AX_Y = 2;
export const AX_Z = 4;
export const AX_E = 8;
export const AX_F = 16;
export const AX_ARC = 32; // I, J, K or R: the move is an arc and travels in the plane

// Slots of `val` / `vs` / `ve` / `ks`, by command.
export const S_F = 0; // moves
export const S_S = 0; // M106, M204
export const S_P = 1; // M106, M204, M73
export const S_T = 2; // M204
export const S_R = 3; // M73
export const S_ACCEL = 0; // SET_VELOCITY_LIMIT
export const S_A2D = 1;
export const S_SCV = 2;
export const S_VEL = 3;
export const S_A = 0; // SET_MAX_Z_ACCEL A=
export const S_V = 0; // SET_MAX_Z_VELOCITY V=
export const S_MODE = 0; // SET_PURIFIER_MODE MODE=
export const S_FAN_SPEED = 1;
export const S_DYNAMIC = 2; // DYNAMIC_FAN_CONTROL=

const N_SET_VELOCITY_LIMIT = codes('SET_VELOCITY_LIMIT');
const N_SET_MAX_Z_ACCEL = codes('SET_MAX_Z_ACCEL');
const N_SET_MAX_Z_VELOCITY = codes('SET_MAX_Z_VELOCITY');
const N_SET_PURIFIER_MODE = codes('SET_PURIFIER_MODE');
const N_MODE = codes('MODE');
const N_FAN_SPEED = codes('FAN_SPEED');
const N_DYNAMIC = codes('DYNAMIC_FAN_CONTROL');
const N_PREEXTRUDE = codes('SM_PRINT_PREEXTRUDE_FILAMENT');
const N_PRINT_END = codes('PRINT_END');
const N_ACCEL = codes('ACCEL');
const N_ACCEL_TO_DECEL = codes('ACCEL_TO_DECEL');
const N_SCV = codes('SQUARE_CORNER_VELOCITY');
const N_VELOCITY = codes('VELOCITY');
const N_MCR = codes('MINIMUM_CRUISE_RATIO');
const N_A = codes('A');
const N_V = codes('V');
// Feature names whose extrusion `protectSurface` leaves alone: Orca's name, and PrusaSlicer's
// for files forced through from another slicer.
const N_OUTER_WALL = codes('OUTER WALL');
const N_EXTERNAL_PERIMETER = codes('EXTERNAL PERIMETER');

function codes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

/** Decimal number in bytes [s, e), or NaN. Exponents are not G-code. */
export function parseNum(b: Uint8Array, s: number, e: number): number {
  if (s >= e) return NaN;
  let p = s;
  let neg = false;
  const c = b[p] as number;
  if (c === 45) {
    neg = true;
    p++;
  } else if (c === 43) {
    p++;
  }
  let v = 0;
  let digits = 0;
  while (p < e) {
    const d = (b[p] as number) - 48;
    if (d < 0 || d > 9) break;
    v = v * 10 + d;
    p++;
    digits++;
  }
  if (p < e && b[p] === 46) {
    p++;
    let scale = 1;
    while (p < e) {
      const d = (b[p] as number) - 48;
      if (d < 0 || d > 9) break;
      v = v * 10 + d;
      scale *= 10;
      p++;
      digits++;
    }
    v /= scale;
  }
  if (p !== e || digits === 0) return NaN;
  return neg ? -v : v;
}

/** Case-insensitive compare of bytes [s, e) with an upper-case name. */
function isName(b: Uint8Array, s: number, e: number, name: Uint8Array): boolean {
  if (e - s !== name.length) return false;
  for (let i = 0; i < name.length; i++) {
    let c = b[s + i] as number;
    if (c >= 97 && c <= 122) c -= 32;
    if (c !== name[i]) return false;
  }
  return true;
}

export class LineParser {
  kind = K_BLANK;
  /** G/M/T number. */
  num = 0;
  /** Which words a move line carries. */
  axes = 0;
  x = 0;
  y = 0;
  e = 0;
  /** Bit i set when slot i was found. */
  has = 0;
  /** True when SET_VELOCITY_LIMIT carries MINIMUM_CRUISE_RATIO. */
  hasRatio = false;
  /** Slot values, and the byte range of each value's text and the offset of its key. */
  readonly val = new Float64Array(4);
  readonly vs = new Int32Array(4);
  readonly ve = new Int32Array(4);
  readonly ks = new Int32Array(4);
  /** Start of the command on the line, after any indent. */
  start = 0;
  /** End of the last word before any comment: where a new word can be appended. */
  argsEnd = 0;
  /** For K_TYPE: whether the feature is an outer wall. */
  outerWall = false;

  /** Classify the line whose content (without its line ending) is bytes [ls, le). */
  parse(b: Uint8Array, ls: number, le: number): number {
    let p = ls;
    while (p < le && (b[p] === SP || b[p] === TAB)) p++;
    if (p >= le) return (this.kind = K_BLANK);
    this.start = p;
    const c = b[p] as number;
    if (c === SEMI) {
      // ;TYPE:
      if (le - p > 6 && b[p + 1] === 84 && b[p + 2] === 89 && b[p + 3] === 80 && b[p + 4] === 69 && b[p + 5] === 58) {
        let s = p + 6;
        let e = le;
        while (s < e && (b[s] === SP || b[s] === TAB)) s++;
        while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
        this.outerWall = isName(b, s, e, N_OUTER_WALL) || isName(b, s, e, N_EXTERNAL_PERIMETER);
        return (this.kind = K_TYPE);
      }
      return (this.kind = K_COMMENT);
    }
    const u = c & 0xdf;
    const c1 = p + 1 < le ? (b[p + 1] as number) : 0;
    if ((u === 71 || u === 77 || u === 84) && c1 >= 48 && c1 <= 57) {
      let q = p + 1;
      let n = 0;
      while (q < le) {
        const d = (b[q] as number) - 48;
        if (d < 0 || d > 9) break;
        n = n * 10 + d;
        q++;
      }
      const after = q < le ? (b[q] as number) : SP;
      // A sub-code such as G92.1 is a different command.
      if (after === 46) return (this.kind = K_OTHER);
      this.num = n;
      if (u === 71) {
        if (n <= 3) return this.parseMove(b, q, le);
        if (n === 90) return (this.kind = K_G90);
        if (n === 91) return (this.kind = K_G91);
        if (n === 92) {
          this.parseMove(b, q, le);
          return (this.kind = K_G92);
        }
        if (n === 28) return (this.kind = K_G28);
        return (this.kind = K_OTHER);
      }
      if (u === 77) {
        if (n === 106 || n === 107 || n === 204) {
          this.parseWords(b, q, le);
          return (this.kind = n === 106 ? K_M106 : n === 107 ? K_M107 : K_M204);
        }
        if (n === 82) return (this.kind = K_M82);
        if (n === 83) return (this.kind = K_M83);
        if (n === 73) {
          this.parseWords(b, q, le);
          return (this.kind = K_M73);
        }
        return (this.kind = K_OTHER);
      }
      if (after === SP || after === TAB || after === SEMI) return (this.kind = K_TOOL);
      return (this.kind = K_MACRO);
    }
    // Extended command: a name, then KEY=value words.
    let q = p;
    while (q < le) {
      const d = b[q] as number;
      if (d === SP || d === TAB || d === SEMI) break;
      q++;
    }
    if (isName(b, p, q, N_SET_VELOCITY_LIMIT)) {
      this.parsePairs(b, q, le, K_LIMIT);
      return (this.kind = K_LIMIT);
    }
    if (isName(b, p, q, N_PREEXTRUDE)) return (this.kind = K_PREEXTRUDE);
    if (isName(b, p, q, N_PRINT_END)) return (this.kind = K_PRINT_END);
    if (isName(b, p, q, N_SET_MAX_Z_ACCEL)) {
      this.parsePairs(b, q, le, K_ZACCEL);
      return (this.kind = K_ZACCEL);
    }
    if (isName(b, p, q, N_SET_MAX_Z_VELOCITY)) {
      this.parsePairs(b, q, le, K_ZVEL);
      return (this.kind = K_ZVEL);
    }
    if (isName(b, p, q, N_SET_PURIFIER_MODE)) {
      this.parsePairs(b, q, le, K_COVER);
      return (this.kind = K_COVER);
    }
    return (this.kind = K_MACRO);
  }

  /** Words of G0-G3 (and G92): axis presence, X/Y/E values, and the F slot. */
  private parseMove(b: Uint8Array, from: number, le: number): number {
    let axes = 0;
    let p = from;
    let argsEnd = from;
    for (;;) {
      while (p < le && (b[p] === SP || b[p] === TAB)) p++;
      if (p >= le) break;
      const ch = b[p] as number;
      if (ch === SEMI) break;
      const up = ch & 0xdf;
      if (up < 65 || up > 90) {
        p++;
        argsEnd = p;
        continue;
      }
      const key = p;
      p++;
      let vs = p;
      while (vs < le && b[vs] === SP) vs++;
      let ve = vs;
      while (ve < le) {
        const d = b[ve] as number;
        if (d === SP || d === TAB || d === SEMI) break;
        const du = d & 0xdf;
        if (du >= 65 && du <= 90) break;
        ve++;
      }
      if (ve === vs) vs = ve = p;
      switch (up) {
        case 88:
          axes |= AX_X;
          this.x = parseNum(b, vs, ve);
          break;
        case 89:
          axes |= AX_Y;
          this.y = parseNum(b, vs, ve);
          break;
        case 90:
          axes |= AX_Z;
          break;
        case 69:
          axes |= AX_E;
          this.e = parseNum(b, vs, ve);
          break;
        case 70:
          axes |= AX_F;
          this.val[S_F] = parseNum(b, vs, ve);
          this.vs[S_F] = vs;
          this.ve[S_F] = ve;
          this.ks[S_F] = key;
          break;
        case 73:
        case 74:
        case 75:
        case 82:
          axes |= AX_ARC;
          break;
        default:
          break;
      }
      p = ve;
      argsEnd = ve;
    }
    this.axes = axes;
    this.argsEnd = argsEnd;
    return (this.kind = K_MOVE);
  }

  /** Words S, P, T and R of an M-code. */
  private parseWords(b: Uint8Array, from: number, le: number): void {
    let has = 0;
    let p = from;
    let argsEnd = from;
    for (;;) {
      while (p < le && (b[p] === SP || b[p] === TAB)) p++;
      if (p >= le) break;
      const ch = b[p] as number;
      if (ch === SEMI) break;
      const up = ch & 0xdf;
      if (up < 65 || up > 90) {
        p++;
        argsEnd = p;
        continue;
      }
      const key = p;
      p++;
      let vs = p;
      while (vs < le && b[vs] === SP) vs++;
      let ve = vs;
      while (ve < le) {
        const d = b[ve] as number;
        if (d === SP || d === TAB || d === SEMI) break;
        const du = d & 0xdf;
        if (du >= 65 && du <= 90) break;
        ve++;
      }
      if (ve === vs) vs = ve = p;
      const slot = up === 83 ? S_S : up === 80 ? S_P : up === 84 ? S_T : up === 82 ? S_R : -1;
      if (slot >= 0) {
        has |= 1 << slot;
        this.val[slot] = parseNum(b, vs, ve);
        this.vs[slot] = vs;
        this.ve[slot] = ve;
        this.ks[slot] = key;
      }
      p = ve;
      argsEnd = ve;
    }
    this.has = has;
    this.argsEnd = argsEnd;
  }

  /** KEY=value words of an extended command. */
  private parsePairs(b: Uint8Array, from: number, le: number, kind: number): void {
    let has = 0;
    this.hasRatio = false;
    let p = from;
    let argsEnd = from;
    for (;;) {
      while (p < le && (b[p] === SP || b[p] === TAB)) p++;
      if (p >= le) break;
      const ch = b[p] as number;
      if (ch === SEMI || ch === HASH || ch === STAR) break;
      const ts = p;
      let eq = -1;
      while (p < le) {
        const d = b[p] as number;
        if (d === SP || d === TAB || d === SEMI || d === HASH || d === STAR) break;
        if (d === EQ && eq < 0) eq = p;
        p++;
      }
      argsEnd = p;
      if (eq < 0) continue;
      let slot = -1;
      if (kind === K_LIMIT) {
        if (isName(b, ts, eq, N_ACCEL)) slot = S_ACCEL;
        else if (isName(b, ts, eq, N_ACCEL_TO_DECEL)) slot = S_A2D;
        else if (isName(b, ts, eq, N_SCV)) slot = S_SCV;
        else if (isName(b, ts, eq, N_VELOCITY)) slot = S_VEL;
        else if (isName(b, ts, eq, N_MCR)) this.hasRatio = true;
      } else if (kind === K_ZACCEL) {
        if (isName(b, ts, eq, N_A)) slot = S_A;
      } else if (kind === K_COVER) {
        if (isName(b, ts, eq, N_MODE)) slot = S_MODE;
        else if (isName(b, ts, eq, N_FAN_SPEED)) slot = S_FAN_SPEED;
        else if (isName(b, ts, eq, N_DYNAMIC)) slot = S_DYNAMIC;
      } else if (isName(b, ts, eq, N_V)) {
        slot = S_V;
      }
      if (slot >= 0) {
        has |= 1 << slot;
        this.val[slot] = parseNum(b, eq + 1, p);
        this.vs[slot] = eq + 1;
        this.ve[slot] = p;
        this.ks[slot] = ts;
      }
    }
    this.has = has;
    this.argsEnd = argsEnd;
  }
}

// Kinds of move, as Hush treats them.
export const MV_BARE = 0; // no axis word: sets the modal feed rate, or nothing
export const MV_NOOP = 1; // X/Y given but the head does not move and nothing is extruded
export const MV_TRAVEL = 2; // moves in XY without extruding
export const MV_PRINT = 3; // moves in XY while extruding
export const MV_WIPE = 4; // moves in XY while retracting
export const MV_EXTRUDE = 5; // extruder only: retract, prime
export const MV_Z = 6; // Z without XY

/** The modal state that decides what kind of move a line is. Small, so a look-ahead can copy it. */
export class Modal {
  absCoord = true;
  absExtrude = true;
  lastE = 0;
  /** NaN while the position is unknown (after homing, a tool change or a firmware macro). */
  x = NaN;
  y = NaN;
  /** True inside a `;TYPE:Outer wall` section. */
  outerWall = false;

  copyFrom(o: Modal): void {
    this.absCoord = o.absCoord;
    this.absExtrude = o.absExtrude;
    this.lastE = o.lastE;
    this.x = o.x;
    this.y = o.y;
    this.outerWall = o.outerWall;
  }

  /**
   * Kind of the move just parsed, and advance the position.
   *
   * The firmware calls a move extrude-only when the head does not travel
   * (`klippy/toolhead.py` `Move.__init__`), so a line that repeats the current X/Y counts
   * as extrude-only here too. While the position is unknown any X/Y word counts as travel.
   */
  move(p: LineParser): number {
    const a = p.axes;
    let xy = false;
    if (a & AX_ARC && p.num >= 2) {
      // G2/G3: an arc always travels in the plane, even with no X/Y word (a full circle).
      xy = true;
      if (this.absCoord) {
        if (a & AX_X) this.x = p.x;
        if (a & AX_Y) this.y = p.y;
      } else {
        this.x = NaN;
        this.y = NaN;
      }
    } else if (a & (AX_X | AX_Y)) {
      if (this.absCoord) {
        const nx = a & AX_X ? p.x : this.x;
        const ny = a & AX_Y ? p.y : this.y;
        xy = !(nx === this.x && ny === this.y);
        this.x = nx;
        this.y = ny;
      } else {
        const dx = a & AX_X ? p.x : 0;
        const dy = a & AX_Y ? p.y : 0;
        xy = !(dx === 0 && dy === 0);
        this.x += dx;
        this.y += dy;
      }
    }
    let de = 0;
    if (a & AX_E) {
      if (!this.absCoord || !this.absExtrude) {
        de = p.e;
      } else {
        de = p.e - this.lastE;
        this.lastE = p.e;
      }
    }
    if (xy) return de > 0 ? MV_PRINT : de < 0 ? MV_WIPE : MV_TRAVEL;
    if (a & AX_Z) return MV_Z;
    if (a & AX_E) return MV_EXTRUDE;
    if (a & (AX_X | AX_Y)) return MV_NOOP;
    return MV_BARE;
  }

  /** Apply a non-move line that changes how later moves are read. */
  apply(p: LineParser): void {
    switch (p.kind) {
      case K_TYPE:
        this.outerWall = p.outerWall;
        break;
      case K_G90:
        this.absCoord = true;
        break;
      case K_G91:
        this.absCoord = false;
        break;
      case K_M82:
        this.absExtrude = true;
        break;
      case K_M83:
        this.absExtrude = false;
        break;
      case K_G92:
        // G92 with no words zeroes every axis.
        if (p.axes === 0) {
          this.x = 0;
          this.y = 0;
          this.lastE = 0;
        } else {
          if (p.axes & AX_X) this.x = p.x;
          if (p.axes & AX_Y) this.y = p.y;
          if (p.axes & AX_E) this.lastE = p.e;
        }
        break;
      case K_G28:
      case K_TOOL:
      case K_PREEXTRUDE:
      case K_MACRO:
        this.x = NaN;
        this.y = NaN;
        break;
      default:
        break;
    }
  }
}

/** Growable output buffer. Unchanged runs of the source are copied in as single blocks. */
export class ByteWriter {
  private buf: Uint8Array;
  length = 0;

  constructor(capacity: number) {
    this.buf = new Uint8Array(Math.max(64, capacity));
  }

  private grow(extra: number): void {
    const need = this.length + extra;
    if (need <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < need) cap = Math.ceil(cap * 1.5) + 64;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }

  /** Append bytes [from, to) of `src`. */
  copy(src: Uint8Array, from: number, to: number): void {
    const count = to - from;
    if (count <= 0) return;
    this.grow(count);
    if (count < 32) {
      const buf = this.buf;
      let at = this.length;
      for (let i = from; i < to; i++) buf[at++] = src[i] as number;
    } else {
      this.buf.set(src.subarray(from, to), this.length);
    }
    this.length += count;
  }

  /** Append ASCII text. */
  text(s: string): void {
    this.grow(s.length);
    const buf = this.buf;
    let at = this.length;
    for (let i = 0; i < s.length; i++) buf[at++] = s.charCodeAt(i);
    this.length = at;
  }

  /** Drop the last `count` bytes. */
  truncate(count: number): void {
    this.length -= count;
  }

  last(): number {
    return this.length > 0 ? (this.buf[this.length - 1] as number) : -1;
  }

  beforeLast(): number {
    return this.length > 1 ? (this.buf[this.length - 2] as number) : -1;
  }

  finish(): Uint8Array {
    // A view keeps the whole backing buffer alive; copy when the slack is worth reclaiming.
    if (this.buf.length - this.length <= this.length >> 3) return this.buf.subarray(0, this.length);
    return this.buf.slice(0, this.length);
  }
}

/** Bytes [s, e) as text. Only used for the few short ASCII values Hush echoes into comments. */
export function asciiText(b: Uint8Array, s: number, e: number): string {
  let out = '';
  for (let i = s; i < e; i++) out += String.fromCharCode(b[i] as number);
  return out;
}

/** A number as G-code: at most three decimals, no exponent, no trailing zeros. */
export function fmt(value: number): string {
  if (Number.isInteger(value)) return String(value);
  let s = value.toFixed(3);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}
