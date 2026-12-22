import {
  HUSH_CFG,
  HUSH_FAN_CFG,
  includes,
  oldHours,
  readHours,
  samePack,
  settingsIn,
  withInclude,
  withSettings,
  withoutInclude,
} from './config.js';
import { DAY_NAMES, clockOf, formatSchedule, parseSchedule, type NightLevel } from './schedule.js';
import {
  PrinterError,
  configFolder,
  deleteConfig,
  hasConfigFolder,
  printerInfo,
  queryObjects,
  readConfig,
  restartKlipper,
  runCommand,
  writeConfig,
} from './moonraker.js';

/**
 * Night hours on the printer: put `hush.cfg` there with the owner's times in it, make Klipper load
 * it, and check that it did. If Klipper does not come back, every file is put back as it was.
 */

/** The Extended Firmware includes every .cfg in this folder by itself and keeps it across updates. */
const EXTENDED_FOLDER = 'extended/klipper';

/** A U1 has five controllers to bring up after a restart. This has not been timed on one. */
const RESTART_TIMEOUT_MS = 120_000;
const POLL_MS = 500;

/** Two clocks closer than this are taken as the same: both are read to the minute. */
const CLOCK_TOLERANCE_MIN = 2;

export interface NightOptions {
  /** Told what happens as it happens, one short sentence at a time. */
  onStep?: (text: string) => void;
  /** The owner's clock. */
  now?: () => Date;
}

export interface NightStatus {
  /** The macro pack is loaded and knows night hours. */
  installed: boolean;
  /** They are from before a printer could have more than one pair of times. `setNight` replaces them. */
  outdated: boolean;
  /** The night hours, as `parseSchedule` reads them. */
  hours: string | null;
  /** The day and time the macros work with, "Tue 21:43", or null when the printer's clock is not set. */
  clock: string | null;
  /** What the night hours do next, and when. Level null: they end. */
  next: { at: string; level: NightLevel | null } | null;
  /** Quiet mode right now. "armed" means it waits for the first layer of a print. */
  mode: 'off' | 'armed' | 'on';
  level: NightLevel;
  /** HUSH_OFF was typed tonight. */
  skipped: boolean;
  vibration: Vibration | null;
}

/**
 * Snapmaker's Motor Vibration Compensation, new in firmware 2.2.0. "uncalibrated" is how a printer
 * is until its owner runs the calibration on the touchscreen; it does nothing until then.
 */
export type Vibration = 'on' | 'off' | 'uncalibrated';

/** From the status object of `klippy/extras/phase_stepping_calibrate.py`. Null when the firmware has no such thing. */
export function vibrationOf(status: Record<string, unknown> | undefined): Vibration | null {
  if (status?.['calibration_valid'] === undefined) return null;
  if (status['calibration_valid'] !== true) return 'uncalibrated';
  return status['auto_enable'] === true ? 'on' : 'off';
}

export interface NightChange {
  layout: 'stock' | 'extended';
  /** Files written, relative to the configuration folder. */
  written: string[];
  /** Copy of the main config from before Hush touched it, when this run made one. */
  backup: string | null;
  restarted: boolean;
  status: NightStatus;
  /** What the printer's own clock was off by, in minutes, and Hush now corrects. 0 when it was right. */
  clockCorrected: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type MacroState = Record<string, unknown>;

const number = (value: unknown): number => (typeof value === 'number' ? value : -1);

/** The next change of the night hours, from the state of `_HUSH_NIGHT`. */
function nextOf(night: MacroState): NightStatus['next'] {
  const [change, minute, day] = [number(night['change']), number(night['minute']), number(night['day'])];
  if (change < 0 || minute < 0 || !night['hours']) return null;
  const far = day >= 0 && (change - day * 1440 - minute + 10080) % 10080 >= 1440;
  return { at: `${far ? `${DAY_NAMES[Math.floor(change / 1440)]} ` : ''}${clockOf(change)}`, level: (night['change_to'] || null) as NightLevel | null };
}

/** The state of the macros as one thing, from the status objects of `_HUSH` and `_HUSH_NIGHT`. */
export function statusOf(hush: MacroState = {}, night: MacroState = {}, vibration?: MacroState): NightStatus {
  const { mode } = hush;
  const [minute, day, start] = [number(night['minute']), number(night['day']), number(night['start'])];
  const outdated = night['hours'] === undefined && night['start'] !== undefined;
  return {
    // Klipper answers with an empty status for an object it does not have.
    installed: mode !== undefined && (night['hours'] !== undefined || outdated),
    outdated,
    hours: outdated ? (start < 0 ? null : oldHours(clockOf(start), clockOf(number(night['end'])), String(night['level']))) : readHours(String(night['hours'] ?? '')),
    clock: minute < 0 ? null : `${day < 0 ? '' : `${DAY_NAMES[day]} `}${clockOf(minute)}`,
    next: nextOf(night),
    mode: mode === 'on' || mode === 'armed' ? mode : 'off',
    level: (hush['level'] ?? 'night') as NightLevel,
    skipped: night['skip'] === true && (night['active'] ?? '') !== '',
    vibration: vibrationOf(vibration),
  };
}

export async function nightStatus(base: string): Promise<NightStatus> {
  const got = await queryObjects(base, ['gcode_macro _HUSH', 'gcode_macro _HUSH_NIGHT', 'phase_stepping_calibrate']);
  return statusOf(got['gcode_macro _HUSH'], got['gcode_macro _HUSH_NIGHT'], got['phase_stepping_calibrate']);
}

interface Place {
  layout: 'stock' | 'extended';
  /** Path of hush.cfg, relative to the configuration folder. */
  pack: string;
  /** The file Klipper starts from, and its text. */
  main: string;
  mainText: string;
  packText: string | null;
}

async function findPlace(base: string): Promise<Place> {
  const info = await printerInfo(base);
  const folder = await configFolder(base);
  if (!folder.writable) {
    throw new PrinterError(
      "The printer's configuration is locked. On the touchscreen turn on Advanced Mode (Settings, Maintenance), then try again.",
    );
  }
  if (!info.configFile.startsWith(`${folder.path}/`)) {
    throw new PrinterError(`Klipper reads its configuration from ${info.configFile || 'an unknown place'}, which Hush cannot reach. Nothing was changed.`);
  }
  const main = info.configFile.slice(folder.path.length + 1);
  const mainText = await readConfig(base, main);
  if (mainText === null) throw new PrinterError(`The printer has no ${main}. Nothing was changed.`);
  // An owner who added the include line by hand keeps that layout, whatever firmware is on the printer.
  const layout = !includes(mainText, HUSH_CFG) && (await hasConfigFolder(base, EXTENDED_FOLDER)) ? 'extended' : 'stock';
  const cut = main.lastIndexOf('/');
  const pack = layout === 'extended' ? `${EXTENDED_FOLDER}/${HUSH_CFG}` : `${main.slice(0, cut + 1)}${HUSH_CFG}`;
  return { layout, pack, main, mainText, packText: await readConfig(base, pack) };
}

async function refuseWhilePrinting(base: string): Promise<void> {
  const got = await queryObjects(base, ['print_stats']);
  const state = got['print_stats']?.['state'];
  if (state === 'printing' || state === 'paused') {
    throw new PrinterError(`The printer is ${state === 'paused' ? 'in a paused print' : 'printing'}, and this needs a restart of its firmware. Try again when the print is done. Nothing was changed.`);
  }
}

/** Restart Klipper and wait until it says it is ready. Returns what is wrong, or null when all is well. */
async function restartAndWait(base: string): Promise<string | null> {
  await restartKlipper(base);
  const deadline = Date.now() + RESTART_TIMEOUT_MS;
  for (;;) {
    await sleep(POLL_MS);
    try {
      const info = await printerInfo(base);
      if (info.state === 'ready') return null;
      if (info.state === 'error' || info.state === 'shutdown') return info.stateMessage;
    } catch (error) {
      // Moonraker answers with an error until Klipper is back, and a weak Wi-Fi link drops a request now and then.
      if (!(error instanceof PrinterError)) throw error;
    }
    if (Date.now() > deadline) return `it did not come back within ${RESTART_TIMEOUT_MS / 1000} seconds.`;
  }
}

/** Every file a change touches, and how to put it back. */
class Undo {
  private readonly before = new Map<string, string | null>();
  constructor(private readonly base: string) {}

  async write(path: string, text: string, before: string | null): Promise<void> {
    if (!this.before.has(path)) this.before.set(path, before);
    await writeConfig(this.base, path, text);
  }

  async remove(path: string, before: string): Promise<void> {
    if (!this.before.has(path)) this.before.set(path, before);
    await deleteConfig(this.base, path);
  }

  async restore(): Promise<void> {
    // Newest first, so that the main config never names a file that is not there.
    for (const [path, text] of [...this.before].reverse()) {
      if (text === null) await deleteConfig(this.base, path);
      else await writeConfig(this.base, path, text);
    }
  }
}

/** Restart after a change. If Klipper does not accept it, put everything back and restart again. */
async function restartOrUndo(base: string, undo: Undo, options: NightOptions): Promise<void> {
  options.onStep?.("Restarting the printer's firmware");
  const problem = await restartAndWait(base);
  if (problem === null) return;
  options.onStep?.('Klipper did not accept it. Putting everything back');
  await undo.restore();
  const second = await restartAndWait(base);
  throw new PrinterError(
    second === null
      ? `Klipper did not accept the change, so every file was put back and the printer is ready again. Klipper said: ${problem}`
      : `Klipper did not accept the change (${problem}). Every file was put back, but the printer is still not ready: ${second}`,
  );
}

/** Minutes after Monday 00:00. */
function minutesNow(now: Date): number {
  return ((now.getDay() + 6) % 7) * 1440 + now.getHours() * 60 + now.getMinutes();
}

/** The same minute of the week as HUSH_CLOCK takes it. */
const clockCommand = (week: number): string => `HUSH_CLOCK NOW=${clockOf(week)} DAY=${(DAY_NAMES[Math.floor(week / 1440)] as string).toLowerCase()}`;

/** Compare the printer's clock with the owner's and correct Hush, not the printer, if they differ. */
async function setClock(base: string, now: () => Date): Promise<{ corrected: number; offset: number; keep: boolean }> {
  const read = async (): Promise<Record<string, unknown>> => {
    const got = await queryObjects(base, ['gcode_macro _HUSH_NIGHT']);
    return got['gcode_macro _HUSH_NIGHT'] ?? {};
  };
  await runCommand(base, 'HUSH_CLOCK');
  let state = await read();
  const [minute, day] = [number(state['minute']), number(state['day'])];
  const mine = minutesNow(now());
  const printers = minute < 0 || day < 0 ? null : day * 1440 + minute;
  const apart = printers === null ? null : ((mine - printers + 5040 + 10080) % 10080) - 5040;
  if (apart !== null && Math.abs(apart) < CLOCK_TOLERANCE_MIN) return { corrected: 0, offset: Number(state['offset'] ?? 0), keep: true };
  // Time zones differ by whole quarters of an hour. What is left over is the two clocks read a moment apart.
  const zone = apart === null ? 0 : Math.round(apart / 15) * 15;
  const corrected = apart !== null && Math.abs(apart - zone) <= CLOCK_TOLERANCE_MIN ? zone : apart;
  await runCommand(base, clockCommand(printers === null || corrected === null ? mine : (printers + corrected + 10080) % 10080));
  state = await read();
  const offset = Number(state['offset'] ?? 0);
  // An offset to a clock that was never set means nothing after the next restart, so it is not kept.
  return { corrected: corrected ?? 0, offset, keep: state['by_hand'] !== true };
}

/**
 * Set the night hours, putting the macro pack on the printer first when it is not there.
 * `pack` is the text of `firmware/hush.cfg`, `night` is what `parseSchedule` reads. Null keeps the
 * macros and stops the clock.
 *
 * When this version of the pack is already loaded, only its settings change. That needs no
 * restart, so it also works during a print.
 */
export async function setNight(base: string, pack: string, night: string | null, options: NightOptions = {}): Promise<NightChange> {
  const hours = night === null ? null : formatSchedule(parseSchedule(night));
  const now = options.now ?? ((): Date => new Date());
  options.onStep?.('Looking at the printer');
  const place = await findPlace(base);
  const there = place.packText === null ? null : settingsIn(place.packText);
  const offset = there?.clockOffset ?? 0;
  const text = withSettings(pack, { hours, clockOffset: offset });
  const written: string[] = [];
  let backup: string | null = null;
  let restarted = false;

  const loaded = (await printerInfo(base)).state === 'ready' && (await nightStatus(base)).installed;
  if (loaded && place.packText !== null && samePack(place.packText, pack)) {
    options.onStep?.('Saving the night hours');
    await writeConfig(base, place.pack, text);
    written.push(place.pack);
    await runCommand(base, `SET_GCODE_VARIABLE MACRO=_HUSH_SETTINGS VARIABLE=night_hours VALUE="'${hours ?? ''}'"`);
    // BOOT=1 is the way the pack itself loads them, so it does not tell the owner to save them.
    await runCommand(base, hours === null ? 'HUSH_NIGHT OFF=1' : 'HUSH_NIGHT BOOT=1');
  } else {
    await refuseWhilePrinting(base);
    const undo = new Undo(base);
    if (place.packText !== null && !samePack(place.packText, pack)) {
      // Another version, or one the owner edited. Their copy stays on the printer under another name.
      await writeConfig(base, `${place.pack}.old`, place.packText);
    }
    options.onStep?.(`Putting ${HUSH_CFG} on the printer`);
    await undo.write(place.pack, text, place.packText);
    written.push(place.pack);
    if (place.layout === 'stock' && !includes(place.mainText, HUSH_CFG)) {
      backup = `${place.main}.before-hush`;
      await writeConfig(base, backup, place.mainText);
      await undo.write(place.main, withInclude(place.mainText), place.mainText);
      written.push(place.main);
    }
    await restartOrUndo(base, undo, options);
    restarted = true;
    if (!(await nightStatus(base)).installed) {
      options.onStep?.('The macros did not load. Putting everything back');
      await undo.restore();
      await restartAndWait(base);
      throw new PrinterError(`Klipper restarted but did not load ${place.pack}, so every file was put back.`);
    }
  }

  // The pack loads its hours a second after Klipper is ready.
  for (let i = 0; restarted && hours !== null && i < 20 && (await nightStatus(base)).hours === null; i++) await sleep(POLL_MS);

  options.onStep?.("Checking the printer's clock");
  const clock = await setClock(base, now);
  if (clock.keep && clock.offset !== offset) await writeConfig(base, place.pack, withSettings(pack, { hours, clockOffset: clock.offset }));
  return { layout: place.layout, written, backup, restarted, status: await nightStatus(base), clockCorrected: clock.corrected };
}

/** Take Hush off the printer: the files it put there and the include line, nothing else. */
export async function removeNight(base: string, options: NightOptions = {}): Promise<{ removed: string[] }> {
  options.onStep?.('Looking at the printer');
  const place = await findPlace(base);
  const fan = place.pack.replace(HUSH_CFG, HUSH_FAN_CFG);
  const fanText = await readConfig(base, fan);
  const cleaned = withoutInclude(place.mainText);
  if (place.packText === null && fanText === null && cleaned === place.mainText) return { removed: [] };
  await refuseWhilePrinting(base);
  const undo = new Undo(base);
  const removed: string[] = [];
  options.onStep?.('Taking Hush off the printer');
  if (cleaned !== place.mainText) {
    await undo.write(place.main, cleaned, place.mainText);
    removed.push(`the include line in ${place.main}`);
  }
  for (const [path, text] of [[place.pack, place.packText], [fan, fanText]] as const) {
    if (text === null) continue;
    await undo.remove(path, text);
    removed.push(path);
  }
  await restartOrUndo(base, undo, options);
  return { removed };
}

