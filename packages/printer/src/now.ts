import { PrinterError, queryObjects, runCommand } from './moonraker.js';
import { STATUS_OBJECTS, matchClock, statusOf, type NightStatus } from './night.js';
import { BUILT_IN_LEVELS } from './own.js';
import { clockOf, type NightLevel } from './schedule.js';

/** What the printer does at this moment and what quiet mode does about it, read in one request. */
export interface PrinterNow {
  print: PrintNow;
  /** Quiet mode and the night hours. */
  quiet: NightStatus;
  /** Why quiet mode is on, waiting or off, and for how long. One or two sentences. */
  reason: string;
  limits: {
    /** In force right now, mm/s and mm/s². */
    velocity: number;
    accel: number;
    /** What the print asked for, while Hush holds something lower. */
    asked: { velocity: number; accel: number } | null;
  };
  /** Chamber temperature in °C, or null when the printer has no such sensor. */
  chamber: number | null;
  /** Speed of the top cover's fan, 0 to 1, or null when no cover is plugged in. */
  coverFan: number | null;
  /** The chamber light, or null when the printer has none that Klipper knows. */
  light: boolean | null;
}

export interface PrintNow {
  /** `busy`: no print, but the firmware is calibrating, homing or loading filament. */
  state: 'idle' | 'busy' | 'printing' | 'paused' | 'complete' | 'cancelled' | 'error';
  file: string | null;
  layer: number | null;
  layers: number | null;
  /** How far the file is read, 0 to 1. */
  progress: number;
  /** From the time so far and the part of the file that is done. Null until that says anything. */
  secondsLeft: number | null;
  /** How many filaments the printer unloads when this print ends: SM_PRINT_END_AUTO_UNLOAD_FILAMENT. */
  unloads: number;
}

type Status = Record<string, unknown>;

const NOW_OBJECTS = [
  ...STATUS_OBJECTS,
  'toolhead',
  'print_stats',
  'print_task_config',
  'virtual_sdcard',
  'machine_state_manager',
  'temperature_sensor cavity',
  'purifier',
  'led cavity_led',
];

/** Below this share of the file the time so far is mostly heating and the start sequence. */
const ENOUGH = 0.03;

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const PRINT_STATES = ['printing', 'paused', 'complete', 'cancelled', 'error'] as const;

/**
 * For each of them the firmware takes the tool, heats it, blows for 5 s with the part fan at full
 * speed and strokes the filament off at 10,000 mm/s². Hush keeps out of such strokes, and the
 * firmware takes no change to this choice during a print, so the owner should at least know.
 */
function unloadsOf(task: Status): number {
  const [used, unload, soft] = ['extruders_used', 'end_unload_filament', 'filament_soft'].map((name) => (task[name] ?? []) as boolean[]);
  return used!.filter((on, i) => on && unload![i] === true && soft![i] === false).length;
}

function printOf(stats: Status, card: Status, machine: Status, task: Status): PrintNow {
  const known = PRINT_STATES.find((state) => state === stats['state']);
  const info = (stats['info'] ?? {}) as Status;
  const progress = num(card['progress']) ?? 0;
  const spent = num(stats['print_duration']) ?? 0;
  const file = String(stats['filename'] ?? '').replace(/^.*[\\/]/, '');
  const live = known === 'printing' || known === 'paused';
  // 0 is idle and 1 is printing: klippy/extras/machine_state_manager.py.
  const busy = !live && (num(machine['main_state']) ?? 0) > 1;
  return {
    state: busy ? 'busy' : (known ?? 'idle'),
    file: file === '' ? null : file,
    layer: num(info['current_layer']),
    layers: num(info['total_layer']),
    progress,
    secondsLeft: live && progress >= ENOUGH && spent > 0 ? (spent * (1 - progress)) / progress : null,
    unloads: live ? unloadsOf(task) : 0,
  };
}

/** The same questions in the same order as `_HUSH_TICK` and HUSH_STATUS in hush.cfg. */
function reasonOf(got: Record<string, Status>, quiet: NightStatus, print: PrintNow): string {
  const [hush = {}, night = {}, settings = {}] = [got['gcode_macro _HUSH'], got['gcode_macro _HUSH_NIGHT'], got['gcode_macro _HUSH_SETTINGS']];
  const at = (value: unknown): string | null => ((num(value) ?? -1) >= 0 ? clockOf(value as number) : null);
  const { next } = quiet;
  if (!quiet.installed) return 'Hush is not on this printer yet.';

  if (quiet.mode === 'off') {
    const loud = at(hush['loud_until']);
    if (loud !== null) return `Loud until ${loud}. ${hush['loud_level'] ? 'Then quiet mode comes back on.' : 'Then the night hours decide again.'}`;
    if (quiet.skipped) return `Switched off for tonight.${at(night['back']) === null ? '' : ` The night hours start again at ${at(night['back'])}.`}`;
    if ((num(hush['timer_start']) ?? -1) >= 0) return 'A HUSH_IN timer switches it on later.';
    if (quiet.hours === null) return 'No night hours are set.';
    if (quiet.clock === null) return "The printer's clock is not set, so the night hours cannot start.";
    return next === null ? 'Outside the night hours.' : `The night hours start at ${next.at}.`;
  }

  const machine = got['machine_state_manager'] ?? {};
  const position = (got['toolhead']?.['position'] ?? []) as number[];
  const routine =
    (num(machine['main_state']) ?? 0) > 1 || (num(machine['action_code']) ?? 0) !== 0 || (position[1] ?? 0) > (num(settings['service_zone_y']) ?? Number.POSITIVE_INFINITY);
  const wait =
    quiet.mode === 'on'
      ? ''
      : print.state === 'paused'
        ? 'It starts when the paused print goes on. '
        : print.state !== 'printing'
          ? 'It starts with the first layer of the next print. '
          : hush['forced'] !== true && (print.layer ?? 0) < 1
            ? 'It starts with the first layer. The start sequence always runs at full speed. '
            : routine
              ? 'It starts when the printer is done with its own routine. '
              : 'It starts within seconds. ';
  const until = at(hush['until']);
  const long =
    hush['own_night'] === true
      ? next === null
        ? 'Switched on by the night hours, which have no end.'
        : next.level === null
          ? `Switched on by the night hours, until ${next.at}.`
          : `Switched on by the night hours. At ${next.at} the level changes to ${next.level}.`
      : until !== null
        ? `It lasts until ${until}, for every print.`
        : (num(hush['timer_stop']) ?? -1) >= 0
          ? 'It lasts until its timer ends.'
          : settings['keep'] === true
            ? 'It lasts until you switch it off, for every print.'
            : print.state === 'printing' || print.state === 'paused'
              ? 'It lasts until this print ends.'
              : 'It lasts until that print ends.';
  return wait + long;
}

export function nowOf(got: Record<string, Status>): PrinterNow {
  const quiet = statusOf(got);
  const hush = got['gcode_macro _HUSH'] ?? {};
  const toolhead = got['toolhead'] ?? {};
  const cover = got['purifier'] ?? {};
  const color = (got['led cavity_led']?.['color_data'] as number[][] | undefined)?.[0];
  const print = printOf(got['print_stats'] ?? {}, got['virtual_sdcard'] ?? {}, got['machine_state_manager'] ?? {}, got['print_task_config'] ?? {});
  return {
    print,
    quiet,
    reason: reasonOf(got, quiet, print),
    limits: {
      velocity: num(toolhead['max_velocity']) ?? 0,
      accel: num(toolhead['max_accel']) ?? 0,
      asked: quiet.mode === 'on' ? { velocity: num(hush['asked_velocity']) ?? 0, accel: num(hush['asked_accel']) ?? 0 } : null,
    },
    chamber: num(got['temperature_sensor cavity']?.['temperature']),
    coverFan: cover['power_detected'] === true ? num((cover['exhaust_fan'] as Status | undefined)?.['speed']) : null,
    light: color === undefined ? null : color.some((share) => share > 0),
  };
}

export async function printerNow(base: string): Promise<PrinterNow> {
  return nowOf(await queryObjects(base, NOW_OBJECTS));
}

export interface QuietWish {
  on: boolean;
  /** Only for `on`. Without one the printer takes its default level, or keeps the one in force. */
  level?: NightLevel;
  /** "07:00". Without one, `on` lasts until the print ends and `off` until somebody says otherwise. */
  until?: string;
  /** The same as a length of time from now, in minutes, up to a day. */
  minutes?: number;
}

/** "15:42": the time of day so many minutes from now, never early. */
function timeIn(minutes: number, from: Date): string {
  const at = new Date(Math.ceil(from.getTime() / 60_000 + minutes) * 60_000);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/** Switch quiet mode of a running printer. Returns what it is doing afterwards. */
export async function switchQuiet(base: string, { on, level, ...end }: QuietWish, now: () => Date = () => new Date()): Promise<PrinterNow> {
  const until = end.until ?? (end.minutes === undefined ? undefined : timeIn(end.minutes, now()));
  const before = await printerNow(base);
  if (!before.quiet.installed) throw new PrinterError('Hush is not on this printer yet. Setting the night hours puts it there.');
  if (before.quiet.outdated && (until !== undefined || (level !== undefined && !BUILT_IN_LEVELS.some((known) => known === level)))) {
    throw new PrinterError('The macros on this printer are from an older Hush and do not know this. Set the night hours once more to update them.');
  }
  // UNTIL goes by the clock of the macros, which on a printer that was never online knows nothing.
  if (until !== undefined) await matchClock(base, now);
  const answer = await runCommand(base, `${on ? 'HUSH' : 'HUSH_OFF'}${on && level !== undefined ? ` LEVEL=${level}` : ''}${until === undefined ? '' : ` UNTIL=${until}`}`);
  // The macros never raise an error, because that would cancel a print. They say so instead.
  const refused = answer.find((line) => line.includes('Nothing was changed'));
  if (refused !== undefined) throw new PrinterError(refused.replace(/^Hush: /, ''));
  return printerNow(base);
}
