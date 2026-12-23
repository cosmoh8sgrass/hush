import { STOCK } from './levels.js';

/**
 * A file that moves the toolhead in the air at one speed after another, so that a phone can hear
 * which of them are loud on this printer. No filament and no heat.
 *
 * It asks for nothing the slicer does not ask for in every print: the same homing of X and Y,
 * the first toolhead, and moves over the middle of the plate that are no faster and no harder than
 * a stock travel move. Z stays where homing leaves it. PRINT_END is not used, because it unloads the
 * filament where the owner has set that.
 */

/** Speeds to listen to, mm/s, all at the slicer's own acceleration. */
export const CHECKED_SPEEDS = [60, 80, 100, 120, 140, 160, 180, 200, 230, 260, 300, 350, 400, 500] as const;
/** Accelerations to listen to, mm/s², at one speed and with many corners. */
export const CHECKED_ACCELS = [10_000, 5_000, 2_500, 1_200] as const;

const STOCK_ACCEL = 10_000;
const ACCEL_SPEED = 200;
/**
 * Side of the square that is driven, mm. A corner is a start and stop, so a small one is for the
 * accelerations; under 67 mm the firmware's smoothing would not let 1,200 mm/s² reach the speed.
 */
const SIDE = { speed: 120, accel: 70 } as const;
const STEP_SECONDS = 5;
const STILL_SECONDS = 1.5;
/** Long enough to hear the room and the fans before the first step. */
const LEAD_SECONDS = 4;
const CENTRE = 135;

/** One stretch of the check, seconds from the moment the toolhead first stands still in the middle. */
export interface SpeedCheckStep {
  /** `speed-180`, `accel-2500`, or `still` between two of them. */
  level: string;
  /** Still, so that the meter's plan calls it quiet. */
  quiet: boolean;
  start: number;
  end: number;
}

export interface SpeedCheckFile {
  fileName: string;
  gcode: string;
  /** In the shape of the noise meter's plan. */
  plan: { totalSeconds: number; segments: SpeedCheckStep[] };
}

/** Time of `loops` squares, the way the firmware plans them: full stop at both ends, the corner speed in between. */
function squares(loops: number, side: number, speed: number, accel: number): number {
  const corner = STOCK.squareCornerVelocity;
  let seconds = 0;
  for (let n = 0; n < loops * 4; n++) {
    const from = n === 0 ? 0 : corner;
    const to = n === loops * 4 - 1 ? 0 : corner;
    const ramps = (2 * speed * speed - from * from - to * to) / (2 * accel);
    seconds += (2 * speed - from - to) / accel + (side - ramps) / speed;
  }
  return seconds;
}

export function speedCheckFile(): SpeedCheckFile {
  const segments: SpeedCheckStep[] = [];
  const lines: string[] = [];
  let at = 0;
  const add = (level: string, seconds: number): void => {
    segments.push({ level, quiet: level === 'still', start: at, end: at + seconds });
    at += seconds;
  };
  const still = (seconds: number): void => {
    lines.push(`G4 P${seconds * 1000}`);
    add('still', seconds);
  };
  const step = (kind: 'speed' | 'accel', value: number): void => {
    const speed = kind === 'speed' ? value : ACCEL_SPEED;
    const accel = kind === 'accel' ? value : STOCK_ACCEL;
    const side = SIDE[kind];
    const loops = Math.max(1, Math.round(STEP_SECONDS / squares(1, side, speed, accel)));
    const [low, high] = [CENTRE - side / 2, CENTRE + side / 2];
    lines.push(`; ${kind === 'speed' ? `${value} mm/s` : `${value} mm/s2`}`, `M204 S${accel}`);
    for (let n = 0; n < loops; n++) {
      const speedWord = n === 0 ? ` F${speed * 60}` : '';
      lines.push(`G1 X${high}${speedWord}`, `G1 Y${high}`, `G1 X${low}`, `G1 Y${low}`);
    }
    add(`${kind}-${value}`, squares(loops, side, speed, accel));
    still(STILL_SECONDS);
  };
  /** To the first corner of the next kind of square, slowly, inside a stretch that counts for nothing. */
  const goTo = (kind: 'speed' | 'accel'): void => {
    const corner = CENTRE - SIDE[kind] / 2;
    lines.push(`G1 X${corner} Y${corner} F3000`);
  };

  goTo('speed');
  still(LEAD_SECONDS);
  // Each twice, the second time in the other order: what changes while the check runs, such as a fan, weighs on both ends alike.
  for (const speed of CHECKED_SPEEDS) step('speed', speed);
  for (const speed of [...CHECKED_SPEEDS].reverse()) step('speed', speed);
  const between = ((SIDE.speed - SIDE.accel) / 2) * Math.SQRT2;
  for (const accels of [CHECKED_ACCELS, [...CHECKED_ACCELS].reverse()]) {
    if (accels === CHECKED_ACCELS) {
      goTo('accel');
      add('move', between / 50 + 50 / STOCK_ACCEL);
      still(STILL_SECONDS);
    }
    for (const accel of accels) step('accel', accel);
  }

  const minutes = Math.round(at / 60);
  const gcode = [
    '; Hush speed check for the Snapmaker U1',
    `; About ${minutes} minutes. The toolhead moves in the air: no filament, no heat.`,
    '; Take everything off the plate first. Quiet mode has to be off.',
    '; https://github.com/cosmoh8sgrass/u1-hush',
    '',
    'M220 S100',
    'G28 X Y',
    'T0',
    'G90',
    `M204 S${STOCK_ACCEL}`,
    ';LAYER_CHANGE',
    ...lines,
    `M204 S${STOCK_ACCEL}`,
    'PARK_EXTRUDER',
    'G90',
    'G0 X5 Y5 F3000',
    'M84',
    '',
  ].join('\n');
  return { fileName: 'hush-speed-check.gcode', gcode, plan: { totalSeconds: at, segments } };
}
