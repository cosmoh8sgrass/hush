/**
 * Print files nobody sliced: random moves, limits, fans, tool changes, comments and habits of
 * writing, in the shape of a U1 file. The same seed always gives the same file and options.
 */
import { ownLimits } from '../src/levels.js';
import type { HushOptions, QuietLevelId, SpeedBand } from '../src/types.js';

type Random = () => number;

/** mulberry32 */
export function randomFrom(seed: number): Random {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES = ['Outer wall', 'Inner wall', 'Sparse infill', 'Internal solid infill', 'Top surface', 'Bottom surface', 'Gap infill', 'Bridge', 'Overhang wall', 'Support', 'Prime tower', 'Custom', 'Something new'];
const START_AT = Date.UTC(2026, 11, 21, 15, 30);

export interface FuzzCase {
  source: Uint8Array;
  options: HushOptions;
}

export function fuzzCase(seed: number): FuzzCase {
  const random = randomFrom(seed);
  const chance = (p: number): boolean => random() < p;
  const between = (from: number, to: number): number => from + random() * (to - from);
  const pick = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)] as T;

  /** A number the way different programs write one. */
  const number = (value: number, digits = 3): string => {
    const text = value.toFixed(chance(0.2) ? 0 : digits);
    if (text.includes('.') && chance(0.7)) return text.replace(/0+$/, '').replace(chance(0.5) ? /\.$/ : /$^/, '').replace(chance(0.5) ? /^(-?)0\./ : /$^/, '$1.');
    return text;
  };
  const speed = (): string => number(pick([between(60, 3000), between(3000, 12000), between(9000, 36000), 30000, 36000]), 1);

  const out: string[] = [];
  let x = 100;
  let y = 100;
  let z = 0;
  let tool = 0;
  const tools = pick([1, 1, 2, 4]);
  /** Comments and spaces after a command that mean nothing. */
  const say = (command: string): void => {
    let line = command;
    if (chance(0.03)) line = line.replace(/ /g, '  ');
    if (chance(0.02)) line += pick([' ', '\t', ' ;', '; a note', ' ; F99999 X1', ' ; hushed, not by Hush']);
    if (chance(0.01)) line = ` ${line}`;
    out.push(line);
  };
  const moveTo = (reach: number): string => {
    x = Math.min(268, Math.max(2, x + between(-reach, reach)));
    y = Math.min(268, Math.max(2, y + between(-reach, reach)));
    if (chance(0.08)) return `X${number(x)}`;
    if (chance(0.08)) return `Y${number(y)}`;
    return `X${number(x)} Y${number(y)}`;
  };
  const extrude = (): string => `E${number(between(0.005, 1.4), 5)}`;

  const lineMakers: Array<[number, () => void]> = [
    [30, () => say(`G1 ${moveTo(pick([0.3, 3, 40]))} ${extrude()}${chance(0.1) ? ` F${speed()}` : ''}`)],
    [10, () => say(`G1 ${moveTo(150)} F${speed()}`)],
    [4, () => say(`G0 ${moveTo(60)}${chance(0.5) ? ` F${speed()}` : ''}`)],
    [6, () => say(`G1 F${speed()}`)],
    [6, () => out.push(`;TYPE:${pick(TYPES)}`)],
    [
      5,
      () => {
        const accel = Math.round(between(300, 20000));
        say(chance(0.7) ? `SET_VELOCITY_LIMIT ACCEL=${accel}${chance(0.8) ? ` ACCEL_TO_DECEL=${Math.round(accel / 2)}` : ''}` : pick([`M204 S${accel}`, `M204 P${accel} T${accel}`, `SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=${pick([1, 5, 8, 12])}`, `SET_VELOCITY_LIMIT VELOCITY=${pick([100, 250, 500])}`, `SET_VELOCITY_LIMIT ACCEL=${accel} SQUARE_CORNER_VELOCITY=${pick([3, 9])}`]));
      },
    ],
    [3, () => say(`G1 E-${number(between(0.1, 1), 2)} F${pick([1800, 2400])}`)],
    [3, () => say(`G1 E${number(between(0.1, 1), 2)} F${pick([1800, 2400])}`)],
    [
      3,
      () => {
        out.push(';WIPE_START');
        say(`G1 F${speed()};_WIPE`);
        for (let i = 0; i < 1 + random() * 3; i++) say(`G1 ${moveTo(1)} E-${number(between(0.01, 0.2), 4)}`);
        out.push(';WIPE_END');
      },
    ],
    [
      3,
      () => {
        const hop = pick([0.2, 0.4, 1.5]);
        if (chance(0.4)) say(`G2 Z${number(z + hop, 2)} I${number(between(-1, 1))} J${number(between(-1, 1) || 1)} P1  F30000`);
        else say(`G1 ${chance(0.4) ? `${moveTo(5)} ` : ''}Z${number(z + hop, 2)}${chance(0.5) ? ' F30000' : ''}`);
        say(`G1 ${moveTo(80)} F${speed()}`);
        say(`G1 Z${number(z, 2)}`);
      },
    ],
    [
      2,
      () => {
        const [fromX, fromY] = [x, y];
        const r = between(1, 8);
        // Never of no size: the printer refuses that.
        x = fromX > 200 ? fromX - r : fromX + r;
        y = fromY;
        say(`${pick(['G2', 'G3'])} X${number(x)} Y${number(y)} I${((x - fromX) / 2).toFixed(3)} J0 ${extrude()}`);
      },
    ],
    [2, () => say(pick(['M106 S255', 'M106 S0', 'M107', `M106 S${number(between(0, 255), 1)}`, `M106 P2 S${Math.round(between(0, 255))}`, 'M106 P3 S178', 'M106 P2 S0']))],
    [1, () => say(pick(['M104 S220', 'M104 S215 T1', 'M140 S60', 'SET_PRESSURE_ADVANCE ADVANCE=0.02', 'G92 E0', 'M400', 'G4 P250', 'G4 S1', 'M73 P50 R10', 'EXCLUDE_OBJECT_START NAME=a', 'TIMELAPSE_TAKE_FRAME', 'SET_VELOCITY_LIMIT ACCEL_TO_DECEL=4000', 'M117 F9000 X5', '', ' ', ';', '; G1 X5 F9999', 'M220 S100', 'M221 S95']))],
    [1, () => say(`SET_PURIFIER_MODE MODE=${pick([0, 1, 2])} DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=${pick(['0.6', '1', '.25'])} DELAY_OFF=0`)],
    [1, () => say(pick(['SET_LED LED=cavity_led WHITE=1', 'SET_LED LED=cavity_led WHITE=0']))],
    [
      tools > 1 ? 1 : 0,
      () => {
        const marked = chance(0.7);
        tool = Math.floor(random() * tools);
        if (marked) out.push('; CP TOOLCHANGE START');
        say('G91');
        say('G1 Z1.5 F600');
        say('G90');
        say(`M109 S220 T${tool}`);
        say('M400');
        out.push(`T${tool}`);
        if (chance(0.8)) say(`SM_PRINT_PREEXTRUDE_FILAMENT INDEX=${tool}`);
        say('G90');
        if (marked) out.push('; CP TOOLCHANGE END');
        say(`G1 ${moveTo(50)} F${speed()}`);
        say(`G1 Z${number(z, 2)}`);
      },
    ],
  ];
  const weight = lineMakers.reduce((sum, [share]) => sum + share, 0);
  const something = (): void => {
    let at = random() * weight;
    for (const [share, make] of lineMakers) if ((at -= share) < 0) return make();
  };

  const layers = Math.floor(between(1, pick([3, 8, 25])));
  out.push('; HEADER_BLOCK_START', '; generated by Snapmaker Orca 2.4.3 on 2026-12-21', `; total layer number: ${layers}`, '; HEADER_BLOCK_END', '');
  if (chance(0.7)) out.push(`; estimated printing time (normal mode) = ${pick(['12m 5s', '1h 2m 3s', '59s'])}`);
  out.push('; EXECUTABLE_BLOCK_START', ';TYPE:Custom', 'PRINT_START', 'G90', 'M83', 'G28');
  if (chance(0.5)) say('SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.6 DELAY_OFF=0');
  if (chance(0.8)) say('SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000');
  if (chance(0.8)) say('G1 X30 Y30 F30000');
  for (let i = 0; i < layers; i++) {
    z = Math.round((z + pick([0.08, 0.2, 0.28])) * 100) / 100;
    out.push(';LAYER_CHANGE', `;Z:${z}`, ';HEIGHT:0.2');
    if (chance(0.8)) out.push(';BEFORE_LAYER_CHANGE', `;${z}`, 'G92 E0');
    if (chance(0.95)) say(`G1 Z${number(z, 2)}${chance(0.3) ? ' F1200' : ''}`);
    const count = Math.floor(between(0, pick([3, 40, 160])));
    for (let j = 0; j < count; j++) something();
  }
  if (chance(0.95)) {
    out.push(';TYPE:Custom', '; filament end gcode');
    if (chance(0.7)) out.push('M106 S0', 'M106 P2 S0');
    out.push(chance(0.9) ? 'PRINT_END' : 'M104 S0');
  }
  out.push('; EXECUTABLE_BLOCK_END', '', '; CONFIG_BLOCK_START', '; filament_type = PLA;PETG;PLA;PLA', '; printer_model = Snapmaker U1', '; nozzle_diameter = 0.4,0.4,0.4,0.4', '; CONFIG_BLOCK_END');
  const text = out.join(chance(0.2) ? '\r\n' : '\n') + (chance(0.9) ? '\n' : '');

  const levels: QuietLevelId[] = ['evening', 'night', 'silent'];
  const level = pick(levels);
  const options: HushOptions = { level, startAt: START_AT, utcOffsetMinutes: 330, marginMinutes: pick([0, 0, 10]) };
  if (chance(0.25)) options.level = ownLimits(level, { travelSpeed: pick([80, 260, 480]), printSpeed: pick([30, 120, 300]), accel: pick([500, 2000, 9000]) });
  if (chance(0.5)) options.protectSurface = chance(0.5);
  if (chance(0.2)) options.limitAuxFan = false;
  if (chance(0.2)) options.limitCoverFan = false;
  if (chance(0.3)) options.lightOff = true;
  // The print starts at 21:00 and takes minutes, most of it the start routine.
  const clock = (minutes: number): string => `21:${String(Math.floor(minutes) % 60).padStart(2, '0')}`;
  const when = random();
  if (when < 0.45) {
    const from = between(0, 14);
    const to = from + between(1, 20);
    options.quietHours = [{ start: clock(from), end: clock(to), ...(chance(0.3) ? { level: pick(levels) } : {}) }];
    if (chance(0.3)) options.quietHours.push({ start: clock(to), end: clock(to + between(1, 15)), level: pick(levels) });
  } else if (when < 0.55) options.abTest = true;
  if (!options.abTest && chance(0.2)) {
    if (chance(0.5)) options.finishBy = START_AT + between(1, 40) * 60_000;
    else options.addAtMost = between(0, 600);
  }
  // Drawn apart from the rest, so that a seed goes on making the file it always made.
  const more = randomFrom(seed ^ 0x2f6e2b1);
  const some = (p: number): boolean => more() < p;
  const band = (): SpeedBand => {
    const from = Math.round(15 + more() * 300);
    return { from, to: from + Math.round(5 + more() * 150) };
  };
  if (some(0.3)) options.level = ownLimits(level, { avoidSpeeds: some(0.4) ? [band(), band()] : [band()], ...(some(0.5) ? { travelSpeed: 260, printSpeed: 120 } : {}) });
  if (options.abTest && some(0.6)) options.abLevels = some(0.5) ? [options.level, ...levels.filter((id) => id !== options.level).slice(0, 1)] : levels;
  // 21 December 2026 is a Monday, and the hours after midnight belong to the day they began on.
  for (const window of options.quietHours ?? []) if (some(0.2)) window.days = some(0.7) ? [0, 5] : [1, 2];
  return { source: Uint8Array.from(text, (sign) => sign.charCodeAt(0)), options };
}

