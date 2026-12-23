import { PrinterError, askCommand, getResult, runCommand } from './moonraker.js';

/**
 * Quiet limits that are still in force with nothing printing. Klipper keeps the last limits it was
 * given until something sets them again or the firmware restarts, and cancelling a print sets none
 * of them back. After a quiet print was cancelled, the next one starts with quiet limits: slower
 * than it was sliced, and never unsafe.
 */

const LIMITS = {
  velocity: { own: 'max_velocity', words: 'top speed', unit: 'mm/s' },
  corner: { own: 'square_corner_velocity', words: 'corner speed', unit: 'mm/s' },
  zVelocity: { own: 'max_z_velocity', words: 'bed speed', unit: 'mm/s' },
  zAccel: { own: 'max_z_accel', words: 'bed acceleration', unit: 'mm/s²' },
} as const;

export interface LeftLimit {
  words: string;
  unit: string;
  /** In force now. */
  now: number;
  /** What the printer's own configuration says. */
  own: number;
}

export interface LeftLimits {
  /** False while the printer prints or runs a routine of its own: the limits are then meant to be as they are. */
  idle: boolean;
  /**
   * The ones that are lower than the printer's own. Acceleration is not among them: every sliced file
   * sets it and leaves its last value behind, so a low one says nothing, and the next file sets it again.
   */
  low: LeftLimit[];
}

type Status = Record<string, Record<string, unknown>>;

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

interface Read extends LeftLimits {
  /** The `[printer]` section of the printer's configuration. */
  own: Record<string, unknown>;
}

async function read(base: string): Promise<Read> {
  const { status } = (await getResult(base, '/printer/objects/query?configfile=settings&toolhead&print_stats&machine_state_manager')) as { status?: Status };
  const own = ((status?.['configfile']?.['settings'] as Status | undefined)?.['printer'] ?? {}) as Record<string, unknown>;
  const toolhead = status?.['toolhead'] ?? {};
  const state = String(status?.['print_stats']?.['state'] ?? '');
  // 0 is idle: klippy/extras/machine_state_manager.py.
  const idle = !['printing', 'paused'].includes(state) && (num(status?.['machine_state_manager']?.['main_state']) ?? 0) === 0;
  if (!idle) return { idle, low: [], own };
  // Klipper shows the two limits of the bed nowhere. Its commands say them when they are given no value, and change nothing then.
  const answer = await askCommand(base, 'SET_MAX_Z_VELOCITY\nSET_MAX_Z_ACCEL');
  const said = (what: string): number | null => {
    const line = answer.find((text) => text.startsWith(`printer max z ${what}: `));
    return line === undefined ? null : num(Number(line.slice(line.indexOf(': ') + 2)));
  };
  const now = { velocity: num(toolhead['max_velocity']), corner: num(toolhead['square_corner_velocity']), zVelocity: said('velocity'), zAccel: said('accel') };
  const low = (Object.keys(LIMITS) as Array<keyof typeof LIMITS>).flatMap((name) => {
    const { own: key, words, unit } = LIMITS[name];
    const [is, usual] = [now[name], num(own[key])];
    return is !== null && usual !== null && is < usual - 0.001 ? [{ words, unit, now: is, own: usual }] : [];
  });
  return { idle, low, own };
}

/** Asks the printer two questions, and its console shows one of them. So this is for once, not for every few seconds. */
export async function leftLimits(base: string): Promise<LeftLimits> {
  const { idle, low } = await read(base);
  return { idle, low };
}

/**
 * Put the limits of the printer's own configuration back, as a restart of its firmware would. They
 * are the highest the printer allows itself, so a print that runs must keep the ones it set.
 */
export async function resetLimits(base: string): Promise<LeftLimit[]> {
  const { idle, low, own } = await read(base);
  if (!idle) throw new PrinterError('The printer is busy, and the limits in force belong to what it is doing. Nothing was changed. Try again when it is done.');
  const value = (key: string): number => {
    const found = num(own[key]);
    if (found === null) throw new PrinterError(`The printer does not say what its own ${key} is. Nothing was changed. Restarting the printer puts all limits back.`);
    return found;
  };
  await runCommand(
    base,
    [
      `SET_VELOCITY_LIMIT VELOCITY=${value('max_velocity')} ACCEL=${value('max_accel')} MINIMUM_CRUISE_RATIO=${value('minimum_cruise_ratio')} SQUARE_CORNER_VELOCITY=${value('square_corner_velocity')}`,
      `SET_MAX_Z_ACCEL A=${value('max_z_accel')}`,
      `SET_MAX_Z_VELOCITY V=${value('max_z_velocity')}`,
    ].join('\n'),
  );
  const after = await read(base);
  if (after.low.length > 0) throw new PrinterError(`The printer kept a lower ${after.low.map(({ words }) => words).join(' and ')}. Restarting the printer puts all limits back.`);
  return low;
}
