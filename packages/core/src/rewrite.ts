/**
 * The rewriter: applies a policy to the layers that were chosen to be quiet.
 *
 * What it may do to a file is listed in docs/ARCHITECTURE.md ("Rewrite rules"). In short:
 * lower `F` on travel and print moves, lower the slicer's acceleration lines, slow the dock
 * moves of a tool change, set Z and corner limits for the quiet stretch and put them back,
 * and cap fans. It never touches a coordinate or an extrusion amount, and every edit
 * records the sliced value so `unhush` can undo it exactly.
 *
 * Three rules decided from real U1 files:
 *
 * Surface protection. With `protectSurface`, a move that extrudes inside a
 * `;TYPE:Outer wall` section keeps its sliced feed rate and acceleration. Travel and wipe
 * moves in such a section are capped like anywhere else: they lay down no plastic, and in
 * the sample files 15 to 45 % of all travel distance sits inside outer-wall sections, so
 * exempting it would leave most of the noise in.
 *
 * The end of the print. `PRINT_END` (lava/fluidd.cfg) retracts, lifts Z at F2000, parks the
 * toolhead with the dock routine and moves to the front corner. When the last layer is quiet,
 * the lines up to `PRINT_END` stay under its policy and the dock speed cap is set in front of
 * it, so the lift and the park are quiet too. The sliced limits are put back on the lines
 * straight after `PRINT_END`: its last motion is done by then, the macro ends an SD print
 * nowhere, and Snapmaker's own end G-code relies on the lines after it (`TIMELAPSE_STOP`).
 * The macro switches both fans off and sets its own feed rate, so neither is re-stated.
 *
 * Wipes. A move with X/Y and a negative E is a wipe: the slicer spreads part of the
 * retraction along a short path (always between `;WIPE_START` and `;WIPE_END` in Orca
 * output). On such a move `F` also sets how fast the filament is pulled back, so its
 * feed rate is left exactly as sliced, like any other retract.
 *
 * Modal feed rates. Every move has a feed rate it "wants": the sliced one, lowered to the
 * cap if the move is a travel or an unprotected print move. A move that carries its own
 * `F` gets that value written in place. A bare `G1 F…` line is rewritten to what the next
 * move that inherits from it wants. A move that inherits a value it does not want gets an
 * explicit `F` added. So retracts, primes, wipes and Z moves always run at the sliced
 * feed rate, whatever the capped moves around them were given.
 */
import type { GcodeIndex } from '@u1-hush/sim';
import {
  AX_F,
  AX_Z,
  ByteWriter,
  K_COVER,
  K_G28,
  K_G90,
  K_G91,
  K_G92,
  K_LIMIT,
  K_M106,
  K_M107,
  K_M204,
  K_M82,
  K_M83,
  K_MACRO,
  K_MOVE,
  K_PREEXTRUDE,
  K_PRINT_END,
  K_TOOL,
  K_TYPE,
  K_ZACCEL,
  K_ZVEL,
  LF,
  CR,
  LineParser,
  MV_BARE,
  MV_NOOP,
  MV_PRINT,
  MV_TRAVEL,
  MV_WIPE,
  MV_Z,
  Modal,
  S_A,
  S_A2D,
  S_ACCEL,
  S_DYNAMIC,
  S_F,
  S_FAN_SPEED,
  S_MODE,
  S_P,
  S_S,
  S_SCV,
  S_T,
  S_VEL,
  asciiText,
  fmt,
} from './gline.js';
import { HushError } from './errors.js';
import { LIGHT_OFF, LIGHT_ON, lightAfter } from './light.js';
import { COVER_FAN_DEFAULT, STOCK, isIdentityPolicy, steerSpeed, validatePolicy } from './levels.js';
import { CHANGE_MARK, HEADER_PREFIX, HUSH_FORMAT, HUSH_VERSION, INSERT_SUFFIX, findHeaderSlot, hasHushMarks } from './marker.js';
import { estimateHeaderLines, readEstimates } from './retime.js';
import type { EditCounts, LayerLevel, QuietPolicy, RewriteOptions, RewriteResult, SpeedBand } from './types.js';

function samePolicy(a: QuietPolicy | null, b: QuietPolicy | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.travelSpeed === b.travelSpeed &&
    a.printSpeed === b.printSpeed &&
    a.accel === b.accel &&
    a.squareCornerVelocity === b.squareCornerVelocity &&
    a.zAccel === b.zAccel &&
    a.zVelocity === b.zVelocity &&
    a.dockSpeed === b.dockSpeed &&
    a.auxFanMax === b.auxFanMax &&
    a.partFanMax === b.partFanMax &&
    a.coverFanMax === b.coverFanMax &&
    avoidText(a) === avoidText(b)
  );
}

/** A fan ceiling as an `M106 S` value, rounded down so the ceiling is never exceeded. */
function fanCeiling(max: number | null): number {
  return max === null ? -1 : Math.floor(max * 255 + 1e-9);
}

function capText(value: number | null): string {
  return value === null ? 'sliced' : fmt(value);
}

function avoidText(p: QuietPolicy): string {
  return (p.avoidSpeeds ?? []).map(({ from, to }) => `${fmt(from)}-${fmt(to)}`).join(',');
}

/** One `; hush:` line per policy in use, spelling out every cap. */
function policyLine(p: QuietPolicy): string {
  return (
    `policy id=${p.id} travel=${capText(p.travelSpeed)} print=${capText(p.printSpeed)} accel=${capText(p.accel)}` +
    ` corner=${capText(p.squareCornerVelocity)} z_accel=${capText(p.zAccel)} z_velocity=${capText(p.zVelocity)}` +
    ` dock=${capText(p.dockSpeed)} aux_fan=${capText(p.auxFanMax)} part_fan=${capText(p.partFanMax)}` +
    ` cover_fan=${capText(p.coverFanMax)}${p.avoidSpeeds?.length ? ` avoid=${avoidText(p)}` : ''}`
  );
}

/** Runs of layers by level, 1-based and inclusive: `1-12:normal,13-48:night`. */
function planRuns(levels: ReadonlyArray<QuietPolicy | null>): string[] {
  const runs: string[] = [];
  let start = 0;
  for (let i = 1; i <= levels.length; i++) {
    const prev = levels[i - 1] ?? null;
    const here = i < levels.length ? (levels[i] ?? null) : undefined;
    if (here === undefined || (here?.id ?? 'normal') !== (prev?.id ?? 'normal')) {
      const id = prev?.id ?? 'normal';
      runs.push(start + 1 === i ? `${i}:${id}` : `${start + 1}-${i}:${id}`);
      start = i;
    }
  }
  return runs;
}

function cleanNote(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, '?').trim();
}

function headerLines(levels: ReadonlyArray<QuietPolicy | null>, protect: boolean, notes: string[], estimates: string[]): string[] {
  const lines: string[] = [];
  lines.push(`version=${HUSH_VERSION} format=${HUSH_FORMAT}`);
  lines.push('each changed line ends with its sliced values after "; hush", each added line ends with "; hush+"');
  const seen: QuietPolicy[] = [];
  for (const p of levels) {
    if (p && !seen.some((q) => samePolicy(p, q))) seen.push(p);
  }
  for (const p of seen) lines.push(policyLine(p));
  lines.push(`protect_surface=${protect ? 1 : 0}`);
  let quiet = 0;
  for (const p of levels) if (p) quiet++;
  lines.push(`layers=${levels.length} quiet_layers=${quiet}`);
  const runs = planRuns(levels);
  // Kept short per line so a long A/B plan stays readable in an editor.
  for (let i = 0; i < runs.length; i += 12) lines.push(`plan=${runs.slice(i, i + 12).join(',')}`);
  for (const note of notes) {
    const text = cleanNote(note);
    if (text) lines.push(text);
  }
  lines.push(...estimates);
  return lines;
}

export function emptyEdits(): EditCounts {
  return {
    feedRatesCapped: 0,
    accelLinesCapped: 0,
    toolChangesWrapped: 0,
    fanLinesCapped: 0,
    coverFanLinesCapped: 0,
    lightLinesAdded: 0,
    linesInserted: 0,
    linesChanged: 0,
  };
}

/**
 * Rewrite `source` so that layer `i` runs under `layerLevels[i]` (`null`, a missing entry
 * or an all-null policy mean "as sliced"). Everything outside the layers is copied through.
 *
 * `index` is the simulator's index of this exact file. Returns the source itself when no
 * layer is quiet. Throws if the file already carries Hush marks: call `unhush` first.
 */
export function rewrite(
  source: Uint8Array,
  index: Pick<GcodeIndex, 'layers'>,
  layerLevels: ReadonlyArray<LayerLevel | undefined>,
  options: RewriteOptions = {},
): RewriteResult {
  const n = source.length;
  const layers = index.layers;
  const protect = options.protectSurface !== false;
  const edits = emptyEdits();

  const levels: Array<QuietPolicy | null> = [];
  let anyQuiet = false;
  for (let i = 0; i < layers.length; i++) {
    const given = layerLevels[i] ?? null;
    const policy = given && !isIdentityPolicy(given) ? given : null;
    if (policy) {
      validatePolicy(policy);
      anyQuiet = true;
    }
    levels.push(policy);
  }
  if (!anyQuiet) return { output: source, edits, endQuiet: false, darkened: false };

  const slot = findHeaderSlot(source);
  // Marks without a header count too: a second set of marks on top could not be undone.
  if (slot.hushed || hasHushMarks(source)) {
    throw new HushError('already-hushed', 'This file already carries Hush marks. Restore it to the sliced file before rewriting it again.');
  }

  // Byte ranges and their policy, in file order. Gaps between layers are left as sliced.
  const segStart: number[] = [0];
  const segPolicy: Array<QuietPolicy | null> = [null];
  let prevEnd = 0;
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i] as GcodeIndex['layers'][number];
    const start = layer.byteStart;
    const end = layer.byteEnd;
    const atLineStart = (at: number): boolean => at === 0 || at >= n || source[at - 1] === LF;
    if (!(start >= prevEnd && end >= start && end <= n) || !atLineStart(start) || !atLineStart(end)) {
      throw new Error(`Layer ${i} of the index does not line up with this file; the index belongs to a different file.`);
    }
    if (start > prevEnd) {
      segStart.push(prevEnd);
      segPolicy.push(null);
    }
    segStart.push(start);
    segPolicy.push(levels[i] ?? null);
    prevEnd = end;
  }
  // The end block keeps the last layer's policy when it hands over to PRINT_END; without
  // that macro nothing says where its motion stops, so it is left as sliced.
  const lastPolicy = levels[levels.length - 1] ?? null;
  segStart.push(prevEnd);
  segPolicy.push(lastPolicy && hasPrintEnd(source, prevEnd) ? lastPolicy : null);
  const segCount = segStart.length;

  // Line ending of inserted lines: whatever the file uses.
  const firstLf = source.indexOf(LF);
  const eol = firstLf > 0 && source[firstLf - 1] === CR ? '\r\n' : '\n';

  const out = new ByteWriter(n + (n >> 4) + 4096);
  let copied = 0;
  const flushTo = (pos: number): void => {
    if (pos > copied) {
      out.copy(source, copied, pos);
      copied = pos;
    }
  };

  /** Put a whole line in front of the line that starts at `pos` (`pos === n`: at the end). */
  const writeLine = (pos: number, text: string): void => {
    flushTo(pos);
    if (pos >= n && out.length > 0 && out.last() !== LF) {
      // The file does not end with a line ending, and neither may the result.
      out.text(eol);
      out.text(text);
    } else {
      out.text(text);
      out.text(eol);
    }
  };
  const insert = (pos: number, command: string): void => {
    writeLine(pos, command + INSERT_SUFFIX);
    edits.linesInserted++;
  };

  // In-place edits of the current line: replacements in file order, and the undo record.
  const edStart: number[] = [0, 0, 0];
  const edEnd: number[] = [0, 0, 0];
  const edText: string[] = ['', '', ''];
  let edCount = 0;
  let record = '';
  const edit = (start: number, end: number, text: string): void => {
    let i = edCount++;
    while (i > 0 && (edStart[i - 1] as number) > start) {
      edStart[i] = edStart[i - 1] as number;
      edEnd[i] = edEnd[i - 1] as number;
      edText[i] = edText[i - 1] as string;
      i--;
    }
    edStart[i] = start;
    edEnd[i] = end;
    edText[i] = text;
  };
  const note = (text: string): void => {
    record = record ? `${record} ${text}` : text;
  };
  const commit = (le: number): void => {
    for (let i = 0; i < edCount; i++) {
      flushTo(edStart[i] as number);
      out.text(edText[i] as string);
      copied = edEnd[i] as number;
    }
    flushTo(le);
    out.text(CHANGE_MARK);
    out.text(record);
    edits.linesChanged++;
    edCount = 0;
    record = '';
  };

  const P = new LineParser();
  const modal = new Modal();
  // The look-aheads read lines the main pass has not reached, with their own copies.
  const P2 = new LineParser();
  const modal2 = new Modal();

  // Policy of the current stretch, and its caps in file units (0 or -1: no cap).
  // The cast keeps the declared type: it is assigned from closures, which narrowing cannot see.
  let cur = null as QuietPolicy | null;
  let travelCap = 0;
  let printCap = 0;
  let avoid = null as SpeedBand[] | null;
  let accelCap = 0;
  let dockCap = 0;
  let auxCap = -1;
  let partCap = -1;

  // What the sliced file has set at this point.
  let srcF = NaN;
  let srcFs = 0;
  let srcFe = 0;
  // Acceleration is a range because SM_PRINT_PREEXTRUDE_FILAMENT sets 10000 only when it
  // actually runs (it returns early for a filament that was already primed). Until the file
  // states one it is what the last macro or print left: at most the printer's own maximum.
  let srcLo: number = STOCK.preExtrudeAccel;
  let srcHi: number = STOCK.maxAccel;
  let srcScv: number = STOCK.squareCornerVelocity;
  let srcZAccel: number = STOCK.maxZAccel;
  let srcZVel: number = STOCK.maxZVelocity;
  let srcVel: number = STOCK.maxVelocity;
  let srcAux = NaN;
  let srcPart = NaN;
  // The last line that set the top cover's fan to cool the chamber, up to its FAN_SPEED value
  // and after it. The firmware forgets every setting of a mode when it is set again
  // (klippy/extras/purifier.py `_reset_chamber_mode`), so a new speed repeats the whole line.
  let srcCover = null as { head: string; tail: string; speed: number; text: string } | null;

  // What the rewritten file has set. For acceleration NaN means "whatever the sliced file has".
  let outF = NaN;
  let outAccel = NaN;
  let outScv = srcScv;
  let outZAccel = srcZAccel;
  let outZVel = srcZVel;
  let outAux = NaN;
  let outPart = NaN;
  let outCover = NaN;
  let outVel = srcVel;

  let segIdx = 0;
  let segEnd = segCount > 1 ? (segStart[1] as number) : n + 1;
  let ended = false;
  let endQuiet = false;
  const dark = options.lightOff === true;
  let srcLight = dark && lightAfter(source, 0, layers[0]?.byteStart ?? 0, false);
  let darkened = false;

  /** The feed rate for a move that Hush may slow: the sliced one, under a cap and out of the speeds to avoid. */
  const feedUnder = (cap: number): number => {
    const feed = cap > 0 && srcF > cap ? cap : srcF;
    return avoid ? steerSpeed(feed, avoid) : feed;
  };

  const lineEndAt = (from: number): number => {
    const nl = source.indexOf(LF, from);
    return nl < 0 ? n : nl;
  };

  /** Cap, in mm/min, wanted by the next move that inherits the modal feed rate; 0 for none. */
  const peekFeed = (from: number): number => {
    const limit = segEnd < n ? segEnd : n;
    modal2.copyFrom(modal);
    let p = from;
    while (p < limit) {
      const nl = lineEndAt(p);
      let le = nl;
      if (le > p && source[le - 1] === CR) le--;
      const kind = P2.parse(source, p, le);
      if (kind === K_MOVE) {
        const mk = modal2.move(P2);
        // A move with its own F, or another bare F, means nothing inherits this one.
        if (P2.axes & AX_F) return srcF;
        if (mk === MV_TRAVEL) return feedUnder(travelCap);
        if (mk === MV_PRINT) return protect && modal2.outerWall ? srcF : feedUnder(printCap);
        if (mk !== MV_BARE && mk !== MV_NOOP) return srcF;
      } else if (kind === K_PRINT_END) {
        return srcF;
      } else {
        modal2.apply(P2);
      }
      p = nl + 1;
    }
    return srcF;
  };

  /** True when the next XY move is protected outer-wall extrusion and no other acceleration line comes first. */
  const peekGuarded = (from: number): boolean => {
    const limit = segEnd < n ? segEnd : n;
    modal2.copyFrom(modal);
    let p = from;
    while (p < limit) {
      const nl = lineEndAt(p);
      let le = nl;
      if (le > p && source[le - 1] === CR) le--;
      const kind = P2.parse(source, p, le);
      if (kind === K_MOVE) {
        const mk = modal2.move(P2);
        if (mk === MV_TRAVEL || mk === MV_WIPE) return false;
        if (mk === MV_PRINT) return modal2.outerWall;
      } else if (kind === K_M204 || kind === K_PREEXTRUDE || kind === K_PRINT_END) {
        return false;
      } else if (kind === K_LIMIT && P2.has & (1 << S_ACCEL)) {
        return false;
      } else {
        modal2.apply(P2);
      }
      p = nl + 1;
    }
    return false;
  };

  /** Make the acceleration what the move at `pos` should run at. */
  const wantAccel = (pos: number, guarded: boolean): void => {
    if (guarded) {
      if (outAccel === outAccel) {
        if (outAccel !== srcLo) insert(pos, `SET_VELOCITY_LIMIT ACCEL=${fmt(srcLo)}`);
        outAccel = srcLo === srcHi ? NaN : srcLo;
      }
      return;
    }
    const target = srcLo < accelCap ? srcLo : accelCap;
    if (outAccel === outAccel) {
      if (outAccel !== target) {
        insert(pos, `SET_VELOCITY_LIMIT ACCEL=${fmt(target)}`);
        if (target < srcHi) edits.accelLinesCapped++;
        outAccel = target;
      }
    } else if (srcHi > accelCap) {
      insert(pos, `SET_VELOCITY_LIMIT ACCEL=${fmt(target)}`);
      edits.accelLinesCapped++;
      outAccel = target;
    }
  };

  /** Corner speed of the current stretch: the policy's, never above the sliced one. */
  const cornerBase = (): number => {
    const p = cur;
    return p && p.squareCornerVelocity !== null && p.squareCornerVelocity < srcScv ? p.squareCornerVelocity : srcScv;
  };

  /**
   * Make the corner speed right for the move at `pos`. The firmware takes a corner at a speed
   * that grows with square_corner_velocity^2 x the move's acceleration / max_accel
   * (klippy/toolhead.py Move.calc_junction). A wipe's acceleration is held to
   * max_extrude_only_accel and a move with Z to max_z_accel, not to max_accel; when Hush
   * lowers max_accel further than those limits, the ratio grows and the corner would be
   * taken faster than sliced. The bound below keeps it at or under the sliced speed whatever
   * the move's own limit is: for a wipe, scv^2 / max_accel no higher than sliced; for a move
   * with Z, the same with the Z acceleration it may be held to.
   */
  const wantCorner = (pos: number, mk: number, hasZ: boolean): void => {
    let t = cornerBase();
    const lowered = outAccel === outAccel && outAccel < srcHi ? outAccel : 0;
    if (lowered > 0 && (mk === MV_WIPE || hasZ)) {
      let bound = mk === MV_WIPE ? srcScv * Math.sqrt(lowered / srcHi) : Infinity;
      if (hasZ) {
        const z = srcScv * Math.sqrt((lowered * srcZAccel) / (srcHi * outZAccel));
        if (z < bound) bound = z;
      }
      // Rounded down, so the written value never exceeds the bound.
      bound = Math.floor(bound * 1000 + 1e-9) / 1000;
      if (bound < t) t = bound;
    }
    if (outScv !== t) {
      insert(pos, `SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=${fmt(t)}`);
      outScv = t;
    }
  };

  /** Limits that stay set until changed: set them for the current stretch, or put them back. */
  const syncLimits = (pos: number): void => {
    // The dock cap is only ever set around a tool change or PRINT_END; first thing after, it goes.
    if (outVel !== srcVel) {
      insert(pos, `SET_VELOCITY_LIMIT VELOCITY=${fmt(srcVel)}`);
      outVel = srcVel;
    }
    const p = cur;
    let t = cornerBase();
    if (outScv !== t) {
      insert(pos, `SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=${fmt(t)}`);
      outScv = t;
    }
    t = p && p.zAccel !== null && p.zAccel < srcZAccel ? p.zAccel : srcZAccel;
    if (outZAccel !== t) {
      insert(pos, `SET_MAX_Z_ACCEL A=${fmt(t)}`);
      outZAccel = t;
    }
    t = p && p.zVelocity !== null && p.zVelocity < srcZVel ? p.zVelocity : srcZVel;
    if (outZVel !== t) {
      insert(pos, `SET_MAX_Z_VELOCITY V=${fmt(t)}`);
      outZVel = t;
    }
    if (srcAux === srcAux) {
      t = auxCap >= 0 && auxCap < srcAux ? auxCap : srcAux;
      if (outAux !== t) {
        insert(pos, `M106 P2 S${fmt(t)}`);
        if (t < srcAux) edits.fanLinesCapped++;
        outAux = t;
      }
    }
    if (srcPart === srcPart) {
      t = partCap >= 0 && partCap < srcPart ? partCap : srcPart;
      if (outPart !== t) {
        insert(pos, `M106 S${fmt(t)}`);
        if (t < srcPart) edits.fanLinesCapped++;
        outPart = t;
      }
    }
    if (srcCover) {
      t = p && p.coverFanMax !== null && p.coverFanMax < srcCover.speed ? p.coverFanMax : srcCover.speed;
      if (outCover !== t) {
        insert(pos, t === srcCover.speed ? srcCover.text : `${srcCover.head}${fmt(t)}${srcCover.tail}`);
        if (t < srcCover.speed) edits.coverFanLinesCapped++;
        outCover = t;
      }
    }
  };

  /** Start a stretch under `policy`; with `null`, hand the printer back exactly as the sliced file had it. */
  const enter = (policy: QuietPolicy | null, pos: number): void => {
    // After PRINT_END the firmware decides about the light: a print that ends at night stays dark.
    if (dark && !ended && (policy === null) !== (cur === null) && (policy !== null || srcLight)) {
      insert(pos, policy ? LIGHT_OFF : LIGHT_ON);
      edits.lightLinesAdded++;
      if (srcLight) darkened = true;
    }
    cur = policy;
    travelCap = policy && policy.travelSpeed !== null ? policy.travelSpeed * 60 : 0;
    printCap = policy && policy.printSpeed !== null ? policy.printSpeed * 60 : 0;
    avoid = policy?.avoidSpeeds?.length ? policy.avoidSpeeds.map(({ from, to }) => ({ from: from * 60, to: to * 60 })) : null;
    accelCap = policy && policy.accel !== null ? policy.accel : 0;
    dockCap = policy && policy.dockSpeed !== null ? policy.dockSpeed : 0;
    auxCap = policy ? fanCeiling(policy.auxFanMax) : -1;
    partCap = policy ? fanCeiling(policy.partFanMax) : -1;
    syncLimits(pos);
    if (policy) return;
    // Feed rate and acceleration are fixed up move by move inside a quiet stretch; the
    // sliced layers that follow are copied through, so they need both re-stated here.
    if (srcF === srcF && outF !== srcF) {
      insert(pos, `G1 F${asciiText(source, srcFs, srcFe)}`);
      outF = srcF;
    }
    if (outAccel === outAccel) {
      if (outAccel !== srcLo) insert(pos, `SET_VELOCITY_LIMIT ACCEL=${fmt(srcLo)}`);
      outAccel = srcLo === srcHi ? NaN : srcLo;
    }
  };

  // Kept from the start, so the estimate comments can be brought up to date after the
  // rewritten file has been simulated (retime.ts) without adding lines then.
  const header = headerLines(levels, protect, options.headerNotes ?? [], estimateHeaderLines(readEstimates(source)));
  let headerDone = false;
  const writeHeader = (pos: number): void => {
    for (const line of header) writeLine(pos, `${HEADER_PREFIX} ${line}`);
    headerDone = true;
  };

  // Lines to add straight after the current one.
  const after: string[] = [];
  // Set on a quiet PRINT_END: the sliced limits go back in straight after its line.
  let leaveAfter = false;

  let pos = 0;
  while (pos < n) {
    const nl = source.indexOf(LF, pos);
    const next = nl < 0 ? n : nl + 1;
    let le = nl < 0 ? n : nl;
    if (le > pos && source[le - 1] === CR) le--;

    if (!headerDone && pos >= slot.insertAt) writeHeader(pos);

    if (pos >= segEnd && !ended) {
      while (segIdx + 1 < segCount && pos >= (segStart[segIdx + 1] as number)) segIdx++;
      segEnd = segIdx + 1 < segCount ? (segStart[segIdx + 1] as number) : n + 1;
      const policy = segPolicy[segIdx] ?? null;
      if (!samePolicy(policy, cur)) enter(policy, pos);
    }

    const kind = P.parse(source, pos, le);
    switch (kind) {
      case K_MOVE: {
        const hasF = (P.axes & AX_F) !== 0;
        const mk = modal.move(P);
        if (hasF) {
          srcF = P.val[S_F] as number;
          srcFs = P.vs[S_F] as number;
          srcFe = P.ve[S_F] as number;
        }
        if (!cur) {
          if (hasF) outF = srcF;
          break;
        }
        if (mk === MV_BARE) {
          if (!hasF) break;
          const want = peekFeed(next);
          if (want !== srcF && want === want) {
            edit(srcFs, srcFe, fmt(want));
            note(`F=${asciiText(source, srcFs, srcFe)}`);
            edits.feedRatesCapped++;
            commit(le);
          }
          outF = want;
          break;
        }
        if (mk === MV_NOOP) {
          if (hasF) outF = srcF;
          break;
        }
        const guarded = protect && modal.outerWall && mk === MV_PRINT;
        if (accelCap > 0 && (mk === MV_PRINT || mk === MV_WIPE || mk === MV_TRAVEL)) wantAccel(pos, guarded);
        if (mk === MV_PRINT || mk === MV_WIPE || mk === MV_TRAVEL || mk === MV_Z) wantCorner(pos, mk, (P.axes & AX_Z) !== 0);
        const want = mk === MV_TRAVEL ? feedUnder(travelCap) : mk === MV_PRINT && !guarded ? feedUnder(printCap) : srcF;
        if (hasF) {
          if (want !== srcF && want === want) {
            edit(srcFs, srcFe, fmt(want));
            note(`F=${asciiText(source, srcFs, srcFe)}`);
            edits.feedRatesCapped++;
            commit(le);
          }
          outF = want;
        } else if (want === want && outF !== want) {
          const text = want === srcF ? asciiText(source, srcFs, srcFe) : fmt(want);
          edit(P.argsEnd, P.argsEnd, ` F${text}`);
          note('F+');
          if (want < srcF) edits.feedRatesCapped++;
          commit(le);
          outF = want;
        }
        break;
      }

      case K_LIMIT: {
        const has = P.has;
        const accel = has & (1 << S_ACCEL) ? (P.val[S_ACCEL] as number) : NaN;
        const a2d = has & (1 << S_A2D) ? (P.val[S_A2D] as number) : NaN;
        const scv = has & (1 << S_SCV) ? (P.val[S_SCV] as number) : NaN;
        const vel = has & (1 << S_VEL) ? (P.val[S_VEL] as number) : NaN;
        // Of the two it may be, the one that leaves the look-ahead smoothing no weaker.
        const scaleFrom = srcHi;
        if (accel === accel) {
          srcLo = accel;
          srcHi = accel;
        }
        if (scv === scv) srcScv = scv;
        if (vel === vel) {
          srcVel = vel;
          outVel = vel;
        }
        if (!cur) {
          if (accel === accel) outAccel = NaN;
          if (scv === scv) outScv = scv;
          break;
        }
        if (accel === accel) {
          let value = accel;
          if (accelCap > 0 && accel > accelCap && !(protect && peekGuarded(next))) value = accelCap;
          if (value !== accel) {
            edit(P.vs[S_ACCEL] as number, P.ve[S_ACCEL] as number, fmt(value));
            let text = `ACCEL=${asciiText(source, P.vs[S_ACCEL] as number, P.ve[S_ACCEL] as number)}`;
            if (a2d === a2d) {
              // Same ACCEL_TO_DECEL / ACCEL ratio, so the firmware derives the same minimum_cruise_ratio.
              edit(P.vs[S_A2D] as number, P.ve[S_A2D] as number, fmt((a2d * value) / accel));
              text += `/${asciiText(source, P.vs[S_A2D] as number, P.ve[S_A2D] as number)}`;
            }
            note(text);
            edits.accelLinesCapped++;
            outAccel = value;
          } else {
            outAccel = NaN;
          }
        } else if (a2d === a2d && !P.hasRatio && outAccel === outAccel && outAccel !== scaleFrom) {
          // ACCEL_TO_DECEL alone is taken relative to the acceleration in force, which Hush has lowered.
          edit(P.vs[S_A2D] as number, P.ve[S_A2D] as number, fmt((a2d * outAccel) / scaleFrom));
          note(`ACCEL_TO_DECEL=${asciiText(source, P.vs[S_A2D] as number, P.ve[S_A2D] as number)}`);
        }
        if (scv === scv) {
          const cap = cur.squareCornerVelocity;
          if (cap !== null && scv > cap) {
            edit(P.vs[S_SCV] as number, P.ve[S_SCV] as number, fmt(cap));
            note(`SQUARE_CORNER_VELOCITY=${asciiText(source, P.vs[S_SCV] as number, P.ve[S_SCV] as number)}`);
            outScv = cap;
          } else {
            outScv = scv;
          }
        }
        if (edCount > 0) commit(le);
        break;
      }

      case K_M204: {
        const has = P.has;
        const s = has & (1 << S_S) ? (P.val[S_S] as number) : NaN;
        const p = has & (1 << S_P) ? (P.val[S_P] as number) : NaN;
        const t = has & (1 << S_T) ? (P.val[S_T] as number) : NaN;
        // `klippy/toolhead.py` cmd_M204: S wins, otherwise the smaller of P and T; anything else is ignored.
        const accel = s === s ? s : p < t ? p : t;
        if (!(accel > 0)) break;
        srcLo = accel;
        srcHi = accel;
        if (!cur) {
          outAccel = NaN;
          break;
        }
        if (accelCap > 0 && accel > accelCap && !(protect && peekGuarded(next))) {
          if (s === s) {
            edit(P.vs[S_S] as number, P.ve[S_S] as number, fmt(accelCap));
            note(`S=${asciiText(source, P.vs[S_S] as number, P.ve[S_S] as number)}`);
          } else {
            if (p > accelCap) {
              edit(P.vs[S_P] as number, P.ve[S_P] as number, fmt(accelCap));
              note(`P=${asciiText(source, P.vs[S_P] as number, P.ve[S_P] as number)}`);
            }
            if (t > accelCap) {
              edit(P.vs[S_T] as number, P.ve[S_T] as number, fmt(accelCap));
              note(`T=${asciiText(source, P.vs[S_T] as number, P.ve[S_T] as number)}`);
            }
          }
          edits.accelLinesCapped++;
          outAccel = accelCap;
          commit(le);
        } else {
          outAccel = NaN;
        }
        break;
      }

      case K_M106:
      case K_M107: {
        const has = P.has;
        // `klippy/extras/fan.py`: no P is the part fan, P2 the auxiliary fan, other ids are not fitted.
        const aux = (has & (1 << S_P)) !== 0;
        if (aux && P.val[S_P] !== 2) break;
        const hasS = kind === K_M106 && (has & (1 << S_S)) !== 0;
        const value = kind === K_M107 ? 0 : hasS ? (P.val[S_S] as number) : 255;
        if (value !== value) break;
        const cap = aux ? auxCap : partCap;
        let written = value;
        if (cur && cap >= 0 && value > cap) {
          if (hasS) {
            edit(P.vs[S_S] as number, P.ve[S_S] as number, fmt(cap));
            note(`S=${asciiText(source, P.vs[S_S] as number, P.ve[S_S] as number)}`);
          } else {
            edit(P.argsEnd, P.argsEnd, ` S${fmt(cap)}`);
            note('S+');
          }
          edits.fanLinesCapped++;
          commit(le);
          written = cap;
        }
        if (aux) {
          srcAux = value;
          outAux = written;
        } else {
          srcPart = value;
          outPart = written;
        }
        break;
      }

      case K_ZACCEL:
      case K_ZVEL: {
        if (!(P.has & 1)) break;
        const value = P.val[S_A] as number;
        if (value !== value) break;
        const cap = cur ? (kind === K_ZACCEL ? cur.zAccel : cur.zVelocity) : null;
        let written = value;
        if (cap !== null && value > cap) {
          edit(P.vs[S_A] as number, P.ve[S_A] as number, fmt(cap));
          note(`${kind === K_ZACCEL ? 'A' : 'V'}=${asciiText(source, P.vs[S_A] as number, P.ve[S_A] as number)}`);
          commit(le);
          written = cap;
        }
        if (kind === K_ZACCEL) {
          srcZAccel = value;
          outZAccel = written;
        } else {
          srcZVel = value;
          outZVel = written;
        }
        break;
      }

      case K_COVER: {
        const mode = P.has & (1 << S_MODE) ? (P.val[S_MODE] as number) : NaN;
        // Without MODE the firmware does nothing with the line.
        if (mode !== mode) break;
        // Only cooling is capped, and only while the firmware may turn the fan back up by
        // itself: heating the chamber for ABS runs the other fan, which also filters the air.
        const fixed = (P.has & (1 << S_DYNAMIC)) !== 0 && P.val[S_DYNAMIC] !== 1;
        const hasSpeed = (P.has & (1 << S_FAN_SPEED)) !== 0;
        const speed = hasSpeed ? (P.val[S_FAN_SPEED] as number) : COVER_FAN_DEFAULT;
        if (mode !== 1 || fixed || speed !== speed) {
          srcCover = null;
          break;
        }
        const text = asciiText(source, P.start, P.argsEnd);
        const from = hasSpeed ? (P.vs[S_FAN_SPEED] as number) : P.argsEnd;
        const to = hasSpeed ? (P.ve[S_FAN_SPEED] as number) : P.argsEnd;
        srcCover = { head: asciiText(source, P.start, from) + (hasSpeed ? '' : ' FAN_SPEED='), tail: asciiText(source, to, P.argsEnd), speed, text };
        outCover = speed;
        const cap = cur ? cur.coverFanMax : null;
        if (cap !== null && speed > cap) {
          edit(from, to, `${hasSpeed ? '' : ' FAN_SPEED='}${fmt(cap)}`);
          note(hasSpeed ? `FAN_SPEED=${asciiText(source, from, to)}` : 'FAN_SPEED+');
          edits.coverFanLinesCapped++;
          commit(le);
          outCover = cap;
        }
        break;
      }

      case K_TOOL: {
        modal.apply(P);
        // Every move is built with min(speed, max_velocity) (`klippy/toolhead.py` Move.__init__),
        // so this also slows the dock moves the firmware makes inside T<n>.
        if (cur && dockCap > 0 && dockCap < srcVel) {
          insert(pos, `SET_VELOCITY_LIMIT VELOCITY=${fmt(dockCap)}`);
          after.push(`SET_VELOCITY_LIMIT VELOCITY=${fmt(srcVel)}`);
          edits.toolChangesWrapped++;
        }
        break;
      }

      case K_PREEXTRUDE: {
        modal.apply(P);
        if (STOCK.preExtrudeAccel < srcLo) srcLo = STOCK.preExtrudeAccel;
        if (STOCK.preExtrudeAccel > srcHi) srcHi = STOCK.preExtrudeAccel;
        // The macro ends with M107 when it runs, so the part fan is not known after it.
        srcPart = NaN;
        outPart = NaN;
        if (cur && accelCap > 0) {
          const target = srcLo < accelCap ? srcLo : accelCap;
          after.push(`SET_VELOCITY_LIMIT ACCEL=${fmt(target)}`);
          if (target < srcHi) edits.accelLinesCapped++;
          outAccel = target;
        } else {
          outAccel = NaN;
        }
        break;
      }

      case K_PRINT_END: {
        if (cur) {
          if (accelCap > 0) wantAccel(pos, false);
          // Last, so nothing sits between the cap and the macro whose park moves it is for.
          if (dockCap > 0 && dockCap < srcVel) {
            insert(pos, `SET_VELOCITY_LIMIT VELOCITY=${fmt(dockCap)}`);
            outVel = dockCap;
          }
          endQuiet = true;
          leaveAfter = true;
        }
        // lava/fluidd.cfg PRINT_END: `G0 ... F2000` / `G0 X5 Y5 F3000` leave their own feed rate,
        // `M107` and `M107 P2 S0` switch both fans off, `SET_PURIFIER_MODE MODE=0` the cover's.
        srcF = NaN;
        outF = NaN;
        srcAux = 0;
        outAux = 0;
        srcPart = 0;
        outPart = 0;
        srcCover = null;
        ended = true;
        break;
      }

      case K_TYPE:
      case K_G90:
      case K_G91:
      case K_M82:
      case K_M83:
      case K_G92:
      case K_G28:
        modal.apply(P);
        break;

      case K_MACRO:
        modal.apply(P);
        if (dark && pos >= (layers[0]?.byteStart ?? 0)) {
          // On again in the quiet hours, by the file itself.
          if (cur && !ended && lightAfter(source, pos, le, false)) {
            after.push(LIGHT_OFF);
            edits.lightLinesAdded++;
            darkened = true;
          }
          srcLight = lightAfter(source, pos, le, srcLight);
        }
        break;

      default:
        break;
    }

    if (after.length > 0) {
      for (const command of after) insert(next, command);
      after.length = 0;
    }
    if (leaveAfter) {
      leaveAfter = false;
      enter(null, next);
    }
    pos = next;
  }

  if (!headerDone) writeHeader(n);
  if (cur) enter(null, n);
  flushTo(n);
  return { output: out.finish(), edits, endQuiet, darkened };
}

/** True when a `PRINT_END` line sits at or after byte `from`. */
function hasPrintEnd(source: Uint8Array, from: number): boolean {
  const n = source.length;
  const P = new LineParser();
  let pos = from;
  while (pos < n) {
    const nl = source.indexOf(LF, pos);
    let le = nl < 0 ? n : nl;
    if (le > pos && source[le - 1] === CR) le--;
    if (P.parse(source, pos, le) === K_PRINT_END) return true;
    pos = nl < 0 ? n : nl + 1;
  }
  return false;
}

/** A layer plan that is quiet everywhere: the whole-print case and the per-level timing table. */
export function allLayers(index: Pick<GcodeIndex, 'layers'>, policy: QuietPolicy): LayerLevel[] {
  return index.layers.map(() => policy);
}
