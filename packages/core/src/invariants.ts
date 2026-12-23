/**
 * Safety check of a rewritten file against the file it came from.
 *
 * This is deliberately a second implementation: it shares no parsing or bookkeeping with
 * the rewriter or with `unhush`. It reads both files from scratch as text, lines them up
 * itself, and replays what the firmware would have in force at every move. A bug in the
 * rewriter therefore shows up here instead of being repeated.
 *
 * What it enforces:
 *  - the same lines in the same order, apart from lines marked as added;
 *  - a line may differ only if it is a move (its `F` word), an acceleration, corner or
 *    Z-limit command, or a fan command; so every coordinate, temperature, flow,
 *    pressure-advance and tool command, and every comment field, is identical;
 *  - the feed rate in force is never higher than sliced on any move, and exactly as
 *    sliced on extrude-only moves, Z-only moves and wipes;
 *  - acceleration, corner speed, Z limits and fans are never higher than sliced, and the
 *    ACCEL_TO_DECEL ratio is unchanged;
 *  - the top cover's fan is only ever lowered while it cools the chamber and the firmware may
 *    turn it back up by itself, and every other setting of that line, the temperature limits
 *    first, is what the sliced file has in force;
 *  - on a wipe and on a move with Z, whose acceleration the firmware holds to its own
 *    extruder or Z limit, the corner speed is low enough that the lowered acceleration
 *    cannot make the corner faster than sliced;
 *  - the dock speed cap exists only right before a `T<n>` line or `PRINT_END`;
 *  - nothing before the first layer is changed except the header block; the end block
 *    only when the last layer is quiet, and never without a `PRINT_END`; after `PRINT_END`
 *    only lines that put the sliced limits back, straight after it, and once they have run
 *    every limit is what the sliced file has;
 *  - `M73` progress lines may change anywhere, to whole numbers (P at most 100), and the
 *    slicer's estimate comments may change when the header keeps their sliced values;
 *  - every mark states the sliced value truthfully;
 *  - given the plan (which layers are quiet), every other layer is untouched and runs
 *    with exactly the feed rate, acceleration, limits and fan speeds it was sliced with.
 */
import type { InvariantOptions, InvariantReport, InvariantViolation } from './types.js';

const MAX_VIOLATIONS = 100;

// Firmware facts, restated here so this file stands alone (lava/printer.cfg and
// lava/fluidd.cfg of Snapmaker u1-klipper ec74215).
const STOCK_MAX_VELOCITY = 500;
const STOCK_SQUARE_CORNER_VELOCITY = 8;
const STOCK_MAX_Z_VELOCITY = 30;
const STOCK_MAX_Z_ACCEL = 500;
const PREEXTRUDE_ACCEL = 10000;
const STOCK_MAX_ACCEL = 20000;

const ADDED_SUFFIX = ' ; hush+';
const CHANGED_MARK = ' ; hush ';
const HEADER_MARK = '; hush:';

/** The slicer's estimate comments Hush may bring up to date, and the header key that must keep each sliced value. */
const ESTIMATES: ReadonlyArray<{ prefix: string; key: string }> = [{ prefix: '; estimated printing time (normal mode) = ', key: 'sliced_print_time' }];

interface Word {
  key: string;
  value: string;
  /** Offsets in the line: start of the key, start and end of the value. */
  at: number;
  vs: number;
  ve: number;
}

interface Command {
  /** Upper-case command, e.g. "G1", "M106", "SET_VELOCITY_LIMIT"; "" for a blank or comment line. */
  name: string;
  words: Word[];
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

function num(text: string | undefined): number {
  return text !== undefined && NUMBER.test(text) ? Number(text) : NaN;
}

const isLetter = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
/** Digits, sign and point: what the value of a plain word is made of. */
const isValue = (c: number): boolean => (c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43;

/**
 * A move as slicers write it, `G1 X10 Y-2.5 E.4`. Nine lines in ten are one, and
 * a regular expression for each of their words is the slowest part of the check. Null for anything else.
 */
function parseMove(body: string): Command | null {
  const digit = body.charCodeAt(1);
  if (body.charCodeAt(0) !== 71 || digit < 48 || digit > 51 || body.charCodeAt(2) !== 32) return null;
  const words: Word[] = [];
  let i = 2;
  while (i < body.length) {
    if (body.charCodeAt(i) === 32) {
      i++;
      continue;
    }
    const at = i;
    if (!isLetter(body.charCodeAt(i))) return null;
    i++;
    while (i < body.length && isValue(body.charCodeAt(i))) i++;
    if (i === at + 1 || (i < body.length && body.charCodeAt(i) !== 32)) return null;
    words.push({ key: body[at]!.toUpperCase(), value: body.slice(at + 1, i), at, vs: at + 1, ve: i });
  }
  return { name: body.slice(0, 2), words };
}

function parseCommand(line: string): Command {
  const semi = line.indexOf(';');
  // Most comment lines hold nothing else.
  if (semi === 0) return { name: '', words: [] };
  const body = semi < 0 ? line : line.slice(0, semi);
  const move = parseMove(body);
  if (move) return move;
  const classic = /^\s*([GMTgmt])(\d+)(?![.\d])/.exec(body);
  const words: Word[] = [];
  if (classic && !(classic[1]!.toUpperCase() === 'T' && /^[^\s]/.test(body.slice(classic[0].length)))) {
    const name = classic[1]!.toUpperCase() + String(Number(classic[2]));
    const re = /([A-Za-z])( *)([^A-Za-z\s]*)/g;
    re.lastIndex = classic[0].length;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const vs = m.index + 1 + m[2]!.length;
      words.push({ key: m[1]!.toUpperCase(), value: m[3]!, at: m.index, vs, ve: vs + m[3]!.length });
    }
    return { name, words };
  }
  const ext = /^\s*([A-Za-z_][A-Za-z0-9_.]*)/.exec(body);
  if (!ext) return { name: '', words };
  const stop = body.search(/[#*]/);
  const args = stop < 0 ? body : body.slice(0, stop);
  const re = /(\S+?)=(\S*)/g;
  re.lastIndex = ext[0].length;
  let m: RegExpExecArray | null;
  while ((m = re.exec(args)) !== null) {
    const vs = m.index + m[1]!.length + 1;
    words.push({ key: m[1]!.toUpperCase(), value: m[2]!, at: m.index, vs, ve: vs + m[2]!.length });
  }
  return { name: ext[1]!.toUpperCase(), words };
}

function word(cmd: Command, key: string): Word | undefined {
  for (const w of cmd.words) if (w.key === key) return w;
  return undefined;
}

const MOVES = new Set(['G0', 'G1', 'G2', 'G3']);
const AXES = new Set(['X', 'Y', 'Z', 'E', 'I', 'J', 'K', 'R']);
// Extended commands that only set limits and never move the head.
const LIMIT_ONLY = new Set(['SET_VELOCITY_LIMIT', 'SET_MAX_Z_ACCEL', 'SET_MAX_Z_VELOCITY', 'SET_PURIFIER_MODE', 'SET_LED']);

/** klippy/extras/purifier.py `_setup_cool_chamber_mode`: `gcmd.get_float('FAN_SPEED', 0.6, ...)`. */
const COVER_FAN_UNSET = 0.6;

/** True when the cover settings switch off the firmware's own control of the fan speed. */
function coverFixed(settings: string): boolean {
  return /(?:^| )DYNAMIC_FAN_CONTROL=(?!1(?: |$))/.test(settings);
}

/** Every word of a cover command but the fan speed, in one fixed order, to compare two of them. */
function coverSettings(cmd: Command): string {
  return cmd.words
    .filter((w) => w.key !== 'FAN_SPEED')
    .map((w) => `${w.key}=${num(w.value)}`)
    .sort()
    .join(' ');
}

/** Limits in force at one point of one file. */
class Machine {
  f = NaN;
  /**
   * Acceleration if every SM_PRINT_PREEXTRUDE_FILAMENT ran, and if none did (it skips filaments already primed).
   * No print start sets one, so until the file does it is what the firmware's macros leave, or its maximum.
   */
  accelRan = PREEXTRUDE_ACCEL;
  accelSkipped = STOCK_MAX_ACCEL;
  /** minimum_cruise_ratio as the firmware derives it from ACCEL_TO_DECEL, for the same two cases. */
  cruiseRatioRan = NaN;
  cruiseRatio = NaN;
  velocity = STOCK_MAX_VELOCITY;
  corner = STOCK_SQUARE_CORNER_VELOCITY;
  zAccel = STOCK_MAX_Z_ACCEL;
  zVelocity = STOCK_MAX_Z_VELOCITY;
  aux = NaN;
  part = NaN;
  /** Lowest speed of the top cover's fan while it cools the chamber, and the other settings of that line. NaN in any other mode. */
  cover = NaN;
  coverWith = '';
  /** Chamber light: 1 on, 0 off, NaN while the file has not said. */
  light = NaN;

  apply(cmd: Command): void {
    switch (cmd.name) {
      case 'G0':
      case 'G1':
      case 'G2':
      case 'G3': {
        const f = num(word(cmd, 'F')?.value);
        if (f === f) this.f = f;
        break;
      }
      case 'SET_VELOCITY_LIMIT': {
        const a = num(word(cmd, 'ACCEL')?.value);
        const d = num(word(cmd, 'ACCEL_TO_DECEL')?.value);
        const r = num(word(cmd, 'MINIMUM_CRUISE_RATIO')?.value);
        const s = num(word(cmd, 'SQUARE_CORNER_VELOCITY')?.value);
        const v = num(word(cmd, 'VELOCITY')?.value);
        if (r === r) this.cruiseRatio = this.cruiseRatioRan = r;
        else if (d === d) {
          this.cruiseRatio = 1 - Math.min(1, d / (a === a ? a : this.accelSkipped));
          this.cruiseRatioRan = 1 - Math.min(1, d / (a === a ? a : this.accelRan));
        }
        if (a === a) this.accelRan = this.accelSkipped = a;
        if (s === s) this.corner = s;
        if (v === v) this.velocity = v;
        break;
      }
      case 'M204': {
        const s = num(word(cmd, 'S')?.value);
        const p = num(word(cmd, 'P')?.value);
        const t = num(word(cmd, 'T')?.value);
        const a = s === s ? s : Math.min(p, t);
        if (a > 0) this.accelRan = this.accelSkipped = a;
        break;
      }
      case 'SM_PRINT_PREEXTRUDE_FILAMENT':
        this.accelRan = PREEXTRUDE_ACCEL;
        this.part = NaN;
        break;
      case 'PRINT_END':
        // lava/fluidd.cfg: its moves carry their own F, and it ends with M107 and M107 P2 S0.
        this.f = NaN;
        this.part = 0;
        this.aux = 0;
        this.cover = NaN;
        this.coverWith = '';
        break;
      case 'SET_PURIFIER_MODE': {
        const mode = num(word(cmd, 'MODE')?.value);
        if (mode !== mode) break;
        const speed = word(cmd, 'FAN_SPEED');
        this.cover = mode === 1 ? (speed ? num(speed.value) : COVER_FAN_UNSET) : NaN;
        this.coverWith = coverSettings(cmd);
        break;
      }
      // klippy/extras/timelapse.py and defect_detection.py switch the light on for the camera.
      case 'TIMELAPSE_START':
      case 'DEFECT_DETECTION_START':
        this.light = 1;
        break;
      case 'SET_LED':
        if (word(cmd, 'LED')?.value === 'cavity_led') this.light = num(word(cmd, 'WHITE')?.value) > 0 ? 1 : 0;
        break;
      case 'SET_MAX_Z_ACCEL': {
        const a = num(word(cmd, 'A')?.value);
        if (a === a) this.zAccel = a;
        break;
      }
      case 'SET_MAX_Z_VELOCITY': {
        const v = num(word(cmd, 'V')?.value);
        if (v === v) this.zVelocity = v;
        break;
      }
      case 'M106':
      case 'M107': {
        const p = word(cmd, 'P');
        if (p && num(p.value) !== 2) break;
        const s = word(cmd, 'S');
        const value = cmd.name === 'M107' ? 0 : s ? num(s.value) : 255;
        if (value !== value) break;
        if (p) this.aux = value;
        else this.part = value;
        break;
      }
      default:
        break;
    }
  }
}

/** One character for one byte, whatever the byte, so two texts are the same only when their bytes are. */
const BYTES = new TextDecoder('latin1');
/** Decoding many lines at once is several times faster than line by line. */
const WINDOW = 1 << 18;

class Reader {
  pos = 0;
  lineNo = 0;
  start = 0;
  /** Where the line stops, its line ending left out. */
  private end = 0;
  /** The stretch of the file decoded last, and where it starts and stops. */
  private window = '';
  private from = 0;
  private to = 0;
  text = '';
  eol = '';
  constructor(private readonly b: Uint8Array) {}

  /** Moves to the next line. When it is byte for byte the line `twin` stands on, that one's text serves for both. */
  next(twin?: Reader): boolean {
    const b = this.b;
    if (this.pos >= b.length) return false;
    this.start = this.pos;
    const nl = b.indexOf(10, this.pos);
    let end = nl < 0 ? b.length : nl;
    this.eol = nl < 0 ? '' : '\n';
    if (nl >= 0 && end > this.pos && b[end - 1] === 13) {
      end--;
      this.eol = '\r\n';
    }
    this.end = end;
    this.text = twin && this.sameBytes(twin) ? twin.text : this.decode(this.pos, end);
    this.pos = nl < 0 ? b.length : nl + 1;
    this.lineNo++;
    return true;
  }

  private decode(s: number, e: number): string {
    if (s < this.from || e > this.to) {
      this.from = s;
      this.to = Math.min(this.b.length, Math.max(e, s + WINDOW));
      this.window = BYTES.decode(this.b.subarray(this.from, this.to));
    }
    return this.window.slice(s - this.from, e - this.from);
  }

  private sameBytes(twin: Reader): boolean {
    const length = this.end - this.start;
    if (twin.end - twin.start !== length) return false;
    for (let i = 0; i < length; i++) if (this.b[this.start + i] !== twin.b[twin.start + i]) return false;
    return true;
  }

  /** The next line, trimmed, without consuming it; null at the end of the file. */
  peek(): string | null {
    const b = this.b;
    if (this.pos >= b.length) return null;
    const nl = b.indexOf(10, this.pos);
    return this.decode(this.pos, nl < 0 ? b.length : nl).trim();
  }
}

/** `; key = value` and `; key: value` comment fields, the kind the firmware and Moonraker parse. */
const FIELD = /^; ?([A-Za-z][^=:]{0,80}?) ?[=:] ?(.*)$/;

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * Compare a rewritten file with its original. `ok` is true only when every rule in the
 * file comment above holds.
 */
export function checkInvariants(original: Uint8Array, rewritten: Uint8Array, options: InvariantOptions = {}): InvariantReport {
  const violations: InvariantViolation[] = [];
  let total = 0;
  const fail = (code: string, message: string, line?: number): void => {
    total++;
    if (violations.length < MAX_VIOLATIONS) violations.push(line === undefined ? { code, message } : { code, message, line });
  };

  const layers = options.index?.layers;
  const firstLayerAt = layers && layers.length > 0 ? layers[0]!.byteStart : -1;
  const lastLayerEnd = layers && layers.length > 0 ? layers[layers.length - 1]!.byteEnd : -1;
  const plan = layers && options.quietLayers ? options.quietLayers : null;
  // The end block may run under the last layer's policy when that layer is quiet.
  const endAllowed = plan ? plan[plan.length - 1] === true : true;
  let cursor = 0;
  /** Index of the layer that holds byte `at` of the original, or -1. Calls come in file order. */
  const layerAt = (at: number): number => {
    if (!layers) return -1;
    while (cursor < layers.length && at >= layers[cursor]!.byteEnd) cursor++;
    return cursor < layers.length && at >= layers[cursor]!.byteStart ? cursor : -1;
  };
  // One report per sliced stretch is enough: a limit left lowered stays wrong on every line of it.
  let slicedStretchReported = false;

  const A = new Reader(original);
  const B = new Reader(rewritten);
  const before = new Machine();
  const after = new Machine();

  const fieldsA: string[] = [];
  const fieldsB: string[] = [];

  let motionLines = 0;
  let changedLines = 0;
  let insertedLines = 0;
  let lines = 0;

  // Extrusion mode of the sliced file, to tell a wipe from a print move.
  let absCoord = true;
  let absExtrude = true;
  let lastE = 0;
  // Head position in the sliced file, NaN while unknown. The firmware treats a line that
  // names the current X/Y as extrude-only (klippy/toolhead.py Move.__init__), and an
  // extrude-only move has no corner with its neighbours.
  let posX = NaN;
  let posY = NaN;

  let inBody = false;
  let executableSeen = false;
  let printEndSeen = false;
  // A dock cap has been set and the next sliced line must be the tool change.
  let capAwaitingTool = false;
  // A tool change ran under a cap and the next line must lift it.
  let toolAwaitingRestore = false;
  // Straight after PRINT_END: added lines may put the sliced limits back.
  let printEndRestoring = false;
  // A line of the end block was changed or added.
  let endTouched = false;
  const headerB: string[] = [];
  let aborted = false;

  const sameLimitsAtEnd = (where: string, line: number): boolean => {
    const failuresBefore = total;
    if (after.velocity !== before.velocity) fail('limit-not-restored', `VELOCITY is ${after.velocity} at ${where}; the sliced file has ${before.velocity}.`, line);
    if (after.corner !== before.corner) fail('limit-not-restored', `SQUARE_CORNER_VELOCITY is ${after.corner} at ${where}; the sliced file has ${before.corner}.`, line);
    if (after.zAccel !== before.zAccel) fail('limit-not-restored', `Z acceleration is ${after.zAccel} at ${where}; the sliced file has ${before.zAccel}.`, line);
    if (after.zVelocity !== before.zVelocity) fail('limit-not-restored', `Z velocity is ${after.zVelocity} at ${where}; the sliced file has ${before.zVelocity}.`, line);
    // After a pre-extrude the sliced acceleration is one of two values; matching either is a restore.
    if (before.accelSkipped === before.accelSkipped && after.accelSkipped !== before.accelSkipped && after.accelRan !== before.accelRan) {
      fail('limit-not-restored', `Acceleration is ${after.accelSkipped} at ${where}; the sliced file has ${before.accelSkipped}.`, line);
    }
    if (before.f === before.f && after.f !== before.f) {
      fail('limit-not-restored', `The modal feed rate is F${after.f} at ${where}; the sliced file has F${before.f}.`, line);
    }
    if (before.aux === before.aux && after.aux !== before.aux) fail('limit-not-restored', `The auxiliary fan is at S${after.aux} at ${where}; the sliced file has S${before.aux}.`, line);
    if (before.part === before.part && after.part !== before.part) fail('limit-not-restored', `The part fan is at S${after.part} at ${where}; the sliced file has S${before.part}.`, line);
    if (!printEndSeen && before.light === before.light && after.light !== before.light) {
      fail('limit-not-restored', `The chamber light is ${after.light === 1 ? 'on' : 'off'} at ${where}; the sliced file has it ${before.light === 1 ? 'on' : 'off'}.`, line);
    }
    if (!Object.is(after.cover, before.cover)) fail('limit-not-restored', `The cover fan is at ${after.cover} at ${where}; the sliced file has ${before.cover}.`, line);
    return total === failuresBefore;
  };

  const neverHigher = (line: number): void => {
    if (after.corner > before.corner) fail('limit-raised', `SQUARE_CORNER_VELOCITY ${after.corner} is above the sliced ${before.corner}.`, line);
    if (after.zAccel > before.zAccel) fail('limit-raised', `Z acceleration ${after.zAccel} is above the sliced ${before.zAccel}.`, line);
    if (after.zVelocity > before.zVelocity) fail('limit-raised', `Z velocity ${after.zVelocity} is above the sliced ${before.zVelocity}.`, line);
    if (after.aux > before.aux) fail('fan-raised', `Auxiliary fan S${after.aux} is above the sliced S${before.aux}.`, line);
    if (after.part > before.part) fail('fan-raised', `Part fan S${after.part} is above the sliced S${before.part}.`, line);
    if (after.cover > before.cover) fail('fan-raised', `Cover fan ${after.cover} is above the sliced ${before.cover}.`, line);
    if (after.coverWith !== before.coverWith) fail('cover-settings-changed', `The top cover runs with "${after.coverWith}"; the sliced file has "${before.coverWith}".`, line);
  };

  while (B.next()) {
    const textB = B.text;

    if (textB.startsWith(HEADER_MARK)) {
      if (executableSeen) fail('header-misplaced', 'A "; hush:" header line sits after executable G-code.', A.lineNo);
      headerB.push(textB.slice(HEADER_MARK.length).trim());
      continue;
    }

    if (textB.endsWith(ADDED_SUFFIX)) {
      insertedLines++;
      const cmd = parseCommand(textB);
      const keys = cmd.words.map((w) => w.key).join(',');
      const value = num(cmd.words[cmd.words.length - 1]?.value);
      let allowed = false;
      if (cmd.name === 'SET_PURIFIER_MODE') {
        // Only ever a repeat of the cooling line in force, with a lower or the sliced speed, and
        // only where the firmware's own temperature control stays on.
        const speed = num(word(cmd, 'FAN_SPEED')?.value ?? String(COVER_FAN_UNSET));
        if (before.cover !== before.cover || coverSettings(cmd) !== before.coverWith || !(speed >= 0 && speed <= before.cover)) {
          fail('forbidden-insert', `Added line does not repeat the sliced top cover settings: "${textB}".`, A.lineNo);
          continue;
        }
        if (speed < before.cover && coverFixed(before.coverWith)) {
          fail('forbidden-insert', `The top cover's fan was lowered where the firmware may not turn it back up: "${textB}".`, A.lineNo);
        }
        allowed = true;
      } else if (cmd.name === 'SET_LED') {
        // Off at any time; on only where the sliced file has it on.
        if (keys !== 'LED,WHITE' || cmd.words[0]!.value !== 'cavity_led' || !(value === 0 || (value === 1 && before.light === 1))) {
          fail('forbidden-insert', `Added line switches a light the sliced file has not switched on: "${textB}".`, A.lineNo);
          continue;
        }
        allowed = true;
      } else if (cmd.name === 'SET_VELOCITY_LIMIT') allowed = keys === 'VELOCITY' || keys === 'ACCEL' || keys === 'SQUARE_CORNER_VELOCITY';
      else if (cmd.name === 'SET_MAX_Z_ACCEL') allowed = keys === 'A';
      else if (cmd.name === 'SET_MAX_Z_VELOCITY') allowed = keys === 'V';
      else if (cmd.name === 'G1') allowed = keys === 'F';
      else if (cmd.name === 'M106') allowed = keys === 'S' || (keys === 'P,S' && cmd.words[0]!.value === '2');
      if (!allowed || (cmd.name !== 'SET_PURIFIER_MODE' && cmd.name !== 'SET_LED' && (!(value >= 0) || (value === 0 && cmd.name !== 'M106' && keys !== 'SQUARE_CORNER_VELOCITY')))) {
        fail('forbidden-insert', `Added line is not one Hush may add: "${textB}".`, A.lineNo);
        continue;
      }
      // An added line belongs to the sliced line it was put in front of.
      const opensBody = firstLayerAt >= 0 ? A.pos >= firstLayerAt : A.peek() === ';LAYER_CHANGE';
      if (!inBody && !opensBody) fail('changed-outside-layers', `A line was added before the first layer: "${textB}".`, A.lineNo);
      const inEnd = lastLayerEnd >= 0 && A.pos > lastLayerEnd;
      if (printEndSeen) {
        if (!printEndRestoring) fail('changed-after-print-end', `A line was added after PRINT_END, apart from the lines straight after it: "${textB}".`, A.lineNo);
      } else if (inEnd) {
        if (!endAllowed) fail('changed-outside-layers', `A line was added after the last layer, which is not quiet: "${textB}".`, A.lineNo);
        endTouched = true;
      }
      if (plan && layers) {
        // Allowed in a quiet layer, at the very end of one, where the sliced state is handed
        // back, and in a quiet end block up to the lines straight after PRINT_END.
        const next = layerAt(A.pos);
        const closesQuiet = cursor > 0 && layers[cursor - 1]!.byteEnd === A.pos && plan[cursor - 1] === true;
        const quietEnd = endAllowed && inEnd && (!printEndSeen || printEndRestoring);
        if (!(next >= 0 && plan[next] === true) && !closesQuiet && !quietEnd) {
          fail('added-in-sliced-layer', `A line was added in a layer that is not quiet: "${textB}".`, A.lineNo);
        }
      }
      if (toolAwaitingRestore) {
        toolAwaitingRestore = false;
        if (!(keys === 'VELOCITY' && value === before.velocity)) {
          fail('dock-cap-not-lifted', 'The line after a slowed tool change does not restore VELOCITY.', A.lineNo);
        }
      } else if (capAwaitingTool) {
        fail('dock-cap-misplaced', 'A VELOCITY cap is not immediately followed by the tool change.', A.lineNo);
        capAwaitingTool = false;
      }
      after.apply(cmd);
      if (keys === 'VELOCITY' && cmd.name === 'SET_VELOCITY_LIMIT' && after.velocity !== before.velocity) {
        if (after.velocity > before.velocity) fail('limit-raised', `VELOCITY ${after.velocity} is above the sliced ${before.velocity}.`, A.lineNo);
        if (!printEndSeen) capAwaitingTool = true;
      }
      continue;
    }

    if (!A.next(B)) {
      fail('line-added', `The rewritten file has a line the original does not: "${textB.slice(0, 120)}".`);
      aborted = true;
      break;
    }
    lines++;
    const textA = A.text;
    const lineNo = A.lineNo;
    const cmdA = parseCommand(textA);
    const trimmedA = textA.trim();

    if (trimmedA === ';LAYER_CHANGE' && firstLayerAt < 0) inBody = true;
    if (firstLayerAt >= 0 && A.start >= firstLayerAt) inBody = true;
    const atPrintEnd = cmdA.name === 'PRINT_END';
    if (cmdA.name !== '') executableSeen = true;

    if (toolAwaitingRestore) {
      toolAwaitingRestore = false;
      fail('dock-cap-not-lifted', 'The line after a slowed tool change does not restore VELOCITY.', lineNo);
    }
    if (capAwaitingTool) {
      capAwaitingTool = false;
      // Before PRINT_END the cap is for its park moves; the lines after PRINT_END lift it.
      if (/^T\d+$/.test(cmdA.name)) toolAwaitingRestore = true;
      else if (!atPrintEnd) fail('dock-cap-misplaced', 'A VELOCITY cap is not immediately followed by the tool change or PRINT_END.', lineNo);
    }
    if (printEndRestoring) {
      printEndRestoring = false;
      sameLimitsAtEnd('the first line after PRINT_END', lineNo);
    }
    const progressLine = cmdA.name === 'M73';
    const inEnd = lastLayerEnd >= 0 && A.start >= lastLayerEnd;

    if (plan) {
      const here = layerAt(A.start);
      if (here >= 0 ? plan[here] === true : endAllowed && inEnd && !printEndSeen) {
        slicedStretchReported = false;
      } else {
        if (textA !== textB && !progressLine && estimateOf(textA) === null) {
          fail('changed-in-sliced-layer', `A line outside the quiet layers was changed: "${textA.slice(0, 120)}".`, lineNo);
        }
        if (inBody && !slicedStretchReported && !sameLimitsAtEnd(here >= 0 ? `layer ${here + 1}, which is not quiet` : 'a line outside the layers', lineNo)) {
          slicedStretchReported = true;
        }
      }
    }

    const field = cmdA.name === '' && textA.charCodeAt(0) === 59 ? FIELD.exec(textA) : null;
    if (field) fieldsA.push(`${field[1]}=${field[2]}`);

    let cmdB = cmdA;
    const estimate = textA === textB ? null : estimateOf(textA);
    if (textA === textB) {
      if (A.eol !== B.eol) fail('line-ending-changed', 'The line ending of a line was changed.', lineNo);
      if (field) fieldsB.push(`${field[1]}=${field[2]}`);
    } else if (estimate) {
      if (A.eol !== B.eol) fail('line-ending-changed', 'The line ending of a line was changed.', lineNo);
      const kept = headerB.find((h) => h.startsWith(`${estimate.key}=`));
      if (kept === undefined || kept.slice(estimate.key.length + 1) !== textA.slice(estimate.prefix.length)) {
        fail('field-changed', `The estimate "${textA.slice(0, 120)}" was changed and the header does not keep its sliced value.`, lineNo);
      } else if (!textB.startsWith(estimate.prefix) || !/^(?:\d+d )?(?:\d+h )?(?:\d+m )?\d+s$/.test(textB.slice(estimate.prefix.length))) {
        fail('field-changed', `The estimate "${textA.slice(0, 120)}" became "${textB.slice(0, 120)}", which is not a time in the slicer's form.`, lineNo);
      }
      // Compared as the sliced value: the header keeps it, and unhush puts it back.
      if (field) fieldsB.push(`${field[1]}=${field[2]}`);
    } else {
      changedLines++;
      if (cmdA.name === '') {
        const fieldB = FIELD.exec(textB);
        if (fieldB) fieldsB.push(`${fieldB[1]}=${fieldB[2]}`);
      }
      if (A.eol !== B.eol) fail('line-ending-changed', 'The line ending of a line was changed.', lineNo);
      if (!progressLine) {
        if (!inBody) fail('changed-outside-layers', `A line before the first layer was changed: "${textA.slice(0, 120)}".`, lineNo);
        if (printEndSeen || atPrintEnd) fail('changed-after-print-end', `A line at or after PRINT_END was changed: "${textA.slice(0, 120)}".`, lineNo);
        if (lastLayerEnd >= 0 && A.start < firstLayerAt) {
          fail('changed-outside-layers', `A line outside the layers was changed: "${textA.slice(0, 120)}".`, lineNo);
        }
        if (inEnd) {
          if (!endAllowed) fail('changed-outside-layers', `A line after the last layer, which is not quiet, was changed: "${textA.slice(0, 120)}".`, lineNo);
          endTouched = true;
        }
      }

      // Split off the mark; what is left must turn back into the sliced line.
      const mark = textB.lastIndexOf(CHANGED_MARK);
      if (mark < 0) {
        fail('unmarked-change', `A line differs from the original without a "; hush" record: "${textA.slice(0, 120)}".`, lineNo);
        aborted = true;
        break;
      }
      const bodyB = textB.slice(0, mark);
      const recordsFound = textB.slice(mark + CHANGED_MARK.length);
      cmdB = parseCommand(bodyB);
      if (cmdB.name !== cmdA.name) {
        fail('sequence', `Line ${lineNo} is "${textA.slice(0, 80)}" in the original but "${bodyB.slice(0, 80)}" in the rewritten file.`, lineNo);
        aborted = true;
        break;
      }
      const tunable: string[] =
        MOVES.has(cmdA.name) ? ['F']
        : cmdA.name === 'SET_VELOCITY_LIMIT' ? ['ACCEL', 'ACCEL_TO_DECEL', 'SQUARE_CORNER_VELOCITY']
        : cmdA.name === 'M204' ? ['S', 'P', 'T']
        : cmdA.name === 'M106' ? ['S']
        : cmdA.name === 'SET_MAX_Z_ACCEL' ? ['A']
        : cmdA.name === 'SET_MAX_Z_VELOCITY' ? ['V']
        : cmdA.name === 'SET_PURIFIER_MODE' && num(word(cmdA, 'MODE')?.value) === 1 && !coverFixed(coverSettings(cmdA)) ? ['FAN_SPEED']
        : progressLine ? ['P', 'R']
        : [];
      if (tunable.length === 0) {
        fail('forbidden-change', `This line may not be changed: "${textA.slice(0, 120)}" became "${bodyB.slice(0, 120)}".`, lineNo);
      } else {
        // Undo the differences word by word, from the end so offsets stay valid, and
        // note what the mark should say.
        let restored = bodyB;
        const sliced = new Map<string, string>();
        const addedWords: string[] = [];
        let broken = false;
        for (let i = cmdB.words.length - 1; i >= 0; i--) {
          const wb = cmdB.words[i]!;
          if (!tunable.includes(wb.key)) continue;
          const wa = word(cmdA, wb.key);
          if (!wa) {
            // A word Hush added: only F on a move or the speed of a fan, written as " F123".
            const fan = (wb.key === 'S' && cmdA.name === 'M106') || wb.key === 'FAN_SPEED';
            const mayAdd = (wb.key === 'F' && MOVES.has(cmdA.name)) || fan;
            if (!mayAdd || restored[wb.at - 1] !== ' ') broken = true;
            restored = restored.slice(0, wb.at - 1) + restored.slice(wb.ve);
            addedWords.push(wb.key);
            const vb = num(wb.value);
            if (!(vb > 0) && !(vb === 0 && fan)) {
              fail('value-invalid', `${wb.key}${wb.value} is not a value the firmware accepts.`, lineNo);
            }
            if (wb.key === 'S' && !(vb <= 255)) fail('value-raised', `Fan speed S${wb.value} was added to a line that had none.`, lineNo);
          } else if (wa.value !== wb.value) {
            restored = restored.slice(0, wb.vs) + wa.value + restored.slice(wb.ve);
            sliced.set(wb.key, wa.value);
            const va = num(wa.value);
            const vb = num(wb.value);
            if (progressLine) {
              // Progress goes up or down with the new timing; it only has to stay a valid reading.
              if (!/^\d+$/.test(wb.value) || (wb.key === 'P' && vb > 100)) fail('value-invalid', `M73 ${wb.key}${wb.value} is not a progress value.`, lineNo);
              continue;
            }
            if (!(vb <= va)) fail('value-raised', `${wb.key} was raised from ${wa.value} to ${wb.value}.`, lineNo);
            if (!(vb > 0) && !(vb === 0 && (cmdA.name === 'M106' || wb.key === 'FAN_SPEED' || wb.key === 'SQUARE_CORNER_VELOCITY'))) {
              fail('value-invalid', `${wb.key}=${wb.value} is not a value the firmware accepts.`, lineNo);
            }
          }
        }
        const expected: string[] = [];
        for (const key of tunable) {
          const value = sliced.get(key);
          if (addedWords.includes(key)) expected.push(`${key}+`);
          if (value === undefined) continue;
          if (key === 'ACCEL_TO_DECEL' && sliced.has('ACCEL')) continue;
          // Acceleration and its ACCEL_TO_DECEL travel together as ACCEL=a/d.
          if (key === 'ACCEL' && sliced.has('ACCEL_TO_DECEL')) expected.push(`ACCEL=${value}/${sliced.get('ACCEL_TO_DECEL')}`);
          else expected.push(`${key}=${value}`);
        }
        if (broken || restored !== textA) {
          fail('not-restorable', `Line ${lineNo} cannot be turned back into the sliced line: "${textA.slice(0, 100)}" became "${bodyB.slice(0, 100)}".`, lineNo);
        } else if (!sameRecords(recordsFound, expected)) {
          fail('record-wrong', `The record "${recordsFound}" does not state the sliced values (${expected.join(' ')}).`, lineNo);
        }
        if (cmdA.name === 'SET_VELOCITY_LIMIT') {
          const aa = num(word(cmdA, 'ACCEL')?.value);
          const ab = num(word(cmdB, 'ACCEL')?.value);
          const da = num(word(cmdA, 'ACCEL_TO_DECEL')?.value);
          const db = num(word(cmdB, 'ACCEL_TO_DECEL')?.value);
          if (aa === aa && da === da && !nearlyEqual(da / aa, db / ab) && Math.abs(db - (da * ab) / aa) > 0.0006) {
            fail('accel-ratio-changed', `ACCEL_TO_DECEL/ACCEL was ${da}/${aa} and is ${db}/${ab}.`, lineNo);
          }
        }
      }
    }

    before.apply(cmdA);
    after.apply(cmdB);

    if (cmdA.name === 'G90') absCoord = true;
    else if (cmdA.name === 'G91') absCoord = false;
    else if (cmdA.name === 'M82') absExtrude = true;
    else if (cmdA.name === 'M83') absExtrude = false;
    else if (cmdA.name === 'G92') {
      const e = word(cmdA, 'E');
      if (e) lastE = num(e.value);
      else if (cmdA.words.length === 0) lastE = 0;
      if (cmdA.words.length === 0) posX = posY = 0;
      else {
        const x = word(cmdA, 'X');
        const y = word(cmdA, 'Y');
        if (x) posX = num(x.value);
        if (y) posY = num(y.value);
      }
    } else if (cmdA.name === 'SM_PRINT_PREEXTRUDE_FILAMENT') {
      if (after.velocity !== before.velocity) fail('dock-cap-leaked', 'The dock speed cap is still set when SM_PRINT_PREEXTRUDE_FILAMENT runs.', lineNo);
    }
    // Homing, a tool change and any macro may move the head.
    const isMove = MOVES.has(cmdA.name);
    if (!isMove && (cmdA.name === 'G28' || (/^[A-Z_]/.test(cmdA.name) && !/^[GM]\d/.test(cmdA.name) && !LIMIT_ONLY.has(cmdA.name)))) {
      posX = posY = NaN;
    }

    if (isMove) {
      let hasXY = false;
      let hasZ = false;
      let hasAxis = false;
      let de = 0;
      for (const w of cmdA.words) {
        if (!AXES.has(w.key)) continue;
        hasAxis = true;
        if (w.key === 'X' || w.key === 'Y') hasXY = true;
        else if (w.key === 'Z') hasZ = true;
        else if (w.key === 'E') {
          const e = num(w.value);
          if (!absCoord || !absExtrude) de = e;
          else {
            de = e - lastE;
            lastE = e;
          }
        } else if (cmdA.name === 'G2' || cmdA.name === 'G3') hasXY = true;
      }
      const xw = word(cmdA, 'X');
      const yw = word(cmdA, 'Y');
      let moved = hasXY;
      if (cmdA.name === 'G2' || cmdA.name === 'G3') {
        if (!absCoord) posX = posY = NaN;
        else {
          if (xw) posX = num(xw.value);
          if (yw) posY = num(yw.value);
        }
      } else if (xw || yw) {
        if (absCoord) {
          const nx = xw ? num(xw.value) : posX;
          const ny = yw ? num(yw.value) : posY;
          moved = !(nx === posX && ny === posY);
          posX = nx;
          posY = ny;
        } else {
          const dx = xw ? num(xw.value) : 0;
          const dy = yw ? num(yw.value) : 0;
          moved = !(dx === 0 && dy === 0);
          posX += dx;
          posY += dy;
        }
      }
      if (hasAxis) {
        motionLines++;
        if (before.f !== before.f) {
          if (after.f === after.f) fail('feed-invented', 'A move that had no feed rate in the sliced file was given one.', lineNo);
        } else {
          if (!(after.f <= before.f)) fail('feed-raised', `Feed rate F${after.f} is above the sliced F${before.f}.`, lineNo);
          if (after.f !== before.f) {
            if (!hasXY && !hasZ) fail('extrude-only-feed-changed', `An extrude-only move runs at F${after.f}; sliced F${before.f}.`, lineNo);
            else if (!hasXY) fail('z-feed-changed', `A Z-only move runs at F${after.f}; sliced F${before.f}.`, lineNo);
            else if (de < 0) fail('wipe-feed-changed', `A wipe move runs at F${after.f}; sliced F${before.f}.`, lineNo);
          }
        }
        const wipe = moved && de < 0;
        if (wipe || hasZ) {
          // klippy/toolhead.py Move.calc_junction: the corner speed grows with
          // square_corner_velocity^2 x the move's acceleration / max_accel. A wipe keeps the
          // extruder's acceleration limit and a move with Z the Z limit, whatever max_accel
          // is, so a lowered max_accel needs a corner speed lowered in step.
          const accel = Math.max(after.accelRan, after.accelSkipped);
          // After a pre-extrude the sliced file has one of two; either is as sliced.
          const slicedAccel = accel === before.accelRan || accel === before.accelSkipped ? accel : Math.max(before.accelRan, before.accelSkipped);
          if (accel < slicedAccel) {
            let limit = Infinity;
            if (wipe) limit = (before.corner * before.corner * accel) / slicedAccel;
            if (hasZ) limit = Math.min(limit, (before.corner * before.corner * accel * before.zAccel) / (slicedAccel * after.zAccel));
            if (after.corner * after.corner > limit * (1 + 1e-9)) {
              fail(
                'corner-faster',
                `SQUARE_CORNER_VELOCITY ${after.corner} with acceleration ${accel} (sliced ${before.corner} with ${slicedAccel}) lets this ${wipe ? 'wipe' : 'Z'} move take its corners faster than sliced.`,
                lineNo,
              );
            }
          }
        }
        if (hasXY) {
          if (after.accelRan > before.accelRan || after.accelSkipped > before.accelSkipped) {
            fail('accel-raised', `Acceleration ${Math.max(after.accelRan, after.accelSkipped)} is above the sliced ${before.accelSkipped}.`, lineNo);
          }
          if (before.cruiseRatio === before.cruiseRatio && !nearlyEqual(after.cruiseRatio, before.cruiseRatio) && !nearlyEqual(after.cruiseRatio, before.cruiseRatioRan)) {
            fail('accel-ratio-changed', `minimum_cruise_ratio is ${after.cruiseRatio}; the sliced file gives ${before.cruiseRatio}.`, lineNo);
          }
        }
        if (after.velocity !== before.velocity) fail('dock-cap-leaked', `VELOCITY is ${after.velocity} on a move; the sliced file has ${before.velocity}.`, lineNo);
        neverHigher(lineNo);
      }
    }

    if (atPrintEnd && !printEndSeen) {
      printEndSeen = true;
      printEndRestoring = true;
    }
  }

  if (!aborted) {
    if (A.next()) fail('line-missing', `The rewritten file ends before line ${A.lineNo} of the original: "${A.text.slice(0, 120)}".`, A.lineNo);
    else {
      if (toolAwaitingRestore || capAwaitingTool) fail('dock-cap-not-lifted', 'The file ends with the dock speed cap still set.');
      if (!printEndSeen || printEndRestoring) sameLimitsAtEnd('the end of the file', A.lineNo);
      if (endTouched && !printEndSeen) fail('changed-outside-layers', 'The end block was changed, but the file has no PRINT_END to end the quiet stretch.');
      if (fieldsA.length !== fieldsB.length) fail('field-changed', 'The comment fields of the two files differ in number.');
      else {
        for (let i = 0; i < fieldsA.length; i++) {
          if (fieldsA[i] !== fieldsB[i]) {
            fail('field-changed', `Comment field "${fieldsA[i]}" became "${fieldsB[i]}".`);
            break;
          }
        }
      }
    }
  }

  return { ok: total === 0, violations, checked: { lines, motionLines, changedLines, insertedLines } };
}

/** The estimate comment a line is, if any. */
function estimateOf(line: string): { prefix: string; key: string } | null {
  for (const e of ESTIMATES) if (line.startsWith(e.prefix)) return e;
  return null;
}

/** The records on a line, compared as a set of words so their order is free. */
function sameRecords(found: string, expected: string[]): boolean {
  const a = found.split(' ').filter((x) => x.length > 0).sort();
  const b = expected.slice().sort();
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
