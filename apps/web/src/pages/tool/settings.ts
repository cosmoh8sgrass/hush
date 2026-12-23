import { daysIn, OWN_LIMITS, readBands, readQuietHours, writeBands, writeDayHours, type DayHours, type LimitChanges, type QuietWindow } from '@u1-hush/core';
import type { QuietLevelId } from '../../engine';
import { fromDateTimeInputValue, parseClock, toDateTimeInputValue } from '../../lib/format';
import { QUIET_LEVELS } from '../../lib/levels';
import { buildHash, PATHS } from '../../lib/route';
import { dayHours, defaultForm, type FormState } from './form';

/**
 * An owner's settings as text: what the page remembers between visits and what a link carries.
 * The words are those of the command line. What belongs to one print stays out of it: when it
 * starts, and the A/B test.
 */
export type SavedSettings = Record<string, string>;

const LIMITS: ReadonlyArray<{ key: Exclude<keyof LimitChanges, 'avoidSpeeds'>; word: string; fan?: true }> = [
  { key: 'travelSpeed', word: 'travel' },
  { key: 'printSpeed', word: 'print-speed' },
  { key: 'accel', word: 'accel' },
  { key: 'auxFanMax', word: 'aux-fan', fan: true },
  { key: 'partFanMax', word: 'part-fan', fan: true },
  { key: 'coverFanMax', word: 'cover-fan', fan: true },
];
const AVOID = 'avoid';
const SLICED = 'sliced';
const MOST = 100_000;

const isLevel = (text: string | undefined): text is QuietLevelId => QUIET_LEVELS.includes(text as QuietLevelId);

export function saveSettings(form: FormState): SavedSettings {
  const saved: SavedSettings = {};
  const { level, own } = form;
  if (level !== OWN_LIMITS) saved['level'] = level;
  if (level === OWN_LIMITS || Object.keys(own.changes).length > 0) {
    saved['own'] = own.base;
    for (const { key, word, fan } of LIMITS) {
      const value = own.changes[key];
      if (value !== undefined) saved[word] = value === null ? SLICED : String(fan ? Math.round(value * 100) : value);
    }
    if (own.changes.avoidSpeeds?.length) saved[AVOID] = writeBands(own.changes.avoidSpeeds);
  }
  const hours = dayHours(form)
    .map((entry) => ({ ...entry, spans: entry.spans.filter(({ start, end }) => parseClock(start) !== null && parseClock(end) !== null) }))
    .filter((entry) => entry.days?.length !== 0);
  if (form.when === 'hours' && hours.some((entry) => entry.spans.length > 0)) saved['quiet-hours'] = writeDayHours(hours);
  if (form.timeLimit === 'addAtMost') saved['add-at-most'] = String(form.addAtMost);
  const by = form.timeLimit === 'finishBy' ? form.finishByValue.slice(11, 16) : '';
  if (parseClock(by) !== null) saved['finish-by'] = by;
  if (form.protectSurface !== null) saved['protect-surface'] = form.protectSurface ? 'on' : 'off';
  if (!form.limitAuxFan) saved['limit-aux-fan'] = 'off';
  if (!form.limitCoverFan) saved['limit-cover-fan'] = 'off';
  if (form.lightOff) saved['light'] = 'off';
  return saved;
}

/** The same settings as a command, for a terminal or a slicer's post-processing scripts. */
export function commandFor(form: FormState, fileName: string): string {
  const saved = saveSettings(form);
  const words = ['hush', quoted(harmless(fileName))];
  const flag = (word: string, value = ''): void => void words.push(`--${word}${value === '' ? '' : ` ${quoted(value)}`}`);
  const allLevels = form.abTest && form.abAll;
  if (!allLevels) flag('level', form.level === OWN_LIMITS ? form.own.base : form.level);
  if (!allLevels && form.level === OWN_LIMITS) for (const word of [...LIMITS.map((limit) => limit.word), AVOID]) if (saved[word] !== undefined) flag(word, saved[word]);
  if (form.abTest) flag(allLevels ? 'ab-levels' : 'ab');
  else {
    if (saved['quiet-hours']) flag('quiet-hours', saved['quiet-hours']);
    if (saved['finish-by']) flag('finish-by', saved['finish-by']);
    if (saved['add-at-most']) flag('add-at-most', `${saved['add-at-most']}m`);
  }
  if (form.protectSurface !== null) flag(form.protectSurface ? 'protect-surface' : 'no-protect-surface');
  if (form.level !== OWN_LIMITS && !form.limitAuxFan) flag('keep-aux-fan');
  if (form.level !== OWN_LIMITS && !form.limitCoverFan) flag('keep-cover-fan');
  if (form.lightOff) flag('light-off');
  return words.join(' ');
}

/** A file's name may come from a stranger, and some characters run a command even inside quotes. Such a name is for the owner to type. */
function harmless(fileName: string): string {
  if (!/["$`!%\\\u0000-\u001f\u007f-\u009f\u201c-\u201e]/.test(fileName)) return fileName;
  return /\.3mf$/i.test(fileName) ? 'your-print.gcode.3mf' : 'your-print.gcode';
}

/** PowerShell reads a comma as a list and every shell reads a space as the next word. */
function quoted(text: string): string {
  return /^[\w.:-]+$/.test(text) ? text : `"${text}"`;
}

/** The next time a clock shows `clock`, as a field value. */
function nextTime(clock: string, now: number): string {
  const today = fromDateTimeInputValue(`${toDateTimeInputValue(now).slice(0, 11)}${clock}`) as number;
  return toDateTimeInputValue(today > now ? today : today + 86_400_000);
}

const MOST_SPANS = 4;

/** Null for hours the form has no place for. */
function readWindows(text: string): Pick<FormState, 'windows' | 'otherDays'> | null {
  let entries: DayHours[];
  try {
    entries = readQuietHours(text);
  } catch {
    return null;
  }
  // The form names days once, so days that stand alone become the others, and the rest of the week has no hours.
  const [first] = entries;
  if (entries.length === 1 && first && first.days !== null) {
    const rest = daysIn([first], { days: null });
    entries = [{ days: null, spans: first.spans }, ...(rest.length > 0 ? [{ days: rest, spans: [] }] : [])];
  }
  const [usual, other, ...more] = entries;
  if (!usual || usual.days !== null || usual.spans.length === 0 || more.length > 0) return null;
  // A time field has no 24:00, and a window from midnight to midnight is the whole print.
  const windows = (spans: DayHours['spans']): QuietWindow[] =>
    spans.slice(0, MOST_SPANS).map(({ start, end, level }) => ({ start, end: end === '24:00' ? '00:00' : end, ...(level ? { level } : {}) }));
  const read = { windows: windows(usual.spans), otherDays: other ? { days: [...(other.days ?? [])], windows: windows(other.spans) } : null };
  return [...read.windows, ...(read.otherDays?.windows ?? [])].some(({ start, end }) => start === end) ? null : read;
}

function readLimits(saved: SavedSettings): LimitChanges {
  const changes: LimitChanges = {};
  for (const { key, word, fan } of LIMITS) {
    const text = saved[word];
    if (text === undefined) continue;
    const value = Number(text);
    if (text === SLICED) changes[key] = null;
    else if (text !== '' && Number.isFinite(value) && value >= (fan ? 0 : 1) && value <= (fan ? 100 : MOST)) changes[key] = fan ? value / 100 : value;
  }
  const bands = readBands(saved[AVOID] ?? '');
  if (bands) changes.avoidSpeeds = bands;
  return changes;
}

/** The form for saved settings, or null when there are none. Anything unknown or out of range is left at its default: links are typed by hand and written by other versions. */
export function readSettings(saved: SavedSettings, now: number): FormState | null {
  const form = defaultForm();
  const { level, own } = saved;
  if (isLevel(level)) form.level = level;
  if (isLevel(own)) {
    form.own = { base: own, changes: readLimits(saved) };
    if (!isLevel(level)) form.level = OWN_LIMITS;
  }
  const hours = saved['quiet-hours'] ? readWindows(saved['quiet-hours']) : null;
  if (hours) Object.assign(form, { when: 'hours', ...hours });
  const minutes = Number(saved['add-at-most']);
  if (Number.isInteger(minutes) && minutes > 0 && minutes <= 1440) Object.assign(form, { timeLimit: 'addAtMost', addAtMost: minutes });
  const by = saved['finish-by'];
  if (by && /^\d\d:\d\d$/.test(by) && parseClock(by) !== null) Object.assign(form, { timeLimit: 'finishBy', finishByValue: nextTime(by, now) });
  if (saved['protect-surface'] === 'on' || saved['protect-surface'] === 'off') form.protectSurface = saved['protect-surface'] === 'on';
  if (saved['limit-aux-fan'] === 'off') form.limitAuxFan = false;
  if (saved['limit-cover-fan'] === 'off') form.limitCoverFan = false;
  if (saved['light'] === 'off') form.lightOff = true;
  // The same hours can be written in more than one way.
  return hours !== null || Object.entries(saveSettings(form)).some(([key, value]) => saved[key] === value) ? form : null;
}

const STORAGE_KEY = 'hush-settings';

export function rememberedForm(now: number): FormState | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return saved !== null && typeof saved === 'object' ? readSettings(saved as SavedSettings, now) : null;
  } catch {
    return null;
  }
}

/** Settings that are all at their default are forgotten. */
export function remember(form: FormState): void {
  try {
    if (isDefault(form)) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(saveSettings(form)));
  } catch {
    // The settings still hold for this visit.
  }
}

export function isDefault(form: FormState): boolean {
  return JSON.stringify(saveSettings(form)) === JSON.stringify(saveSettings(defaultForm()));
}

/** Opens the page with the settings this browser remembers, and what the owner found out about their printer. */
export function foundLink(pageUrl: string, found: Pick<LimitChanges, 'travelSpeed' | 'avoidSpeeds'>, now: number): string {
  const form = rememberedForm(now) ?? defaultForm();
  const { base, changes } = form.level === OWN_LIMITS ? form.own : { base: form.level, changes: {} };
  return settingsLink(pageUrl, { ...form, level: OWN_LIMITS, own: { base, changes: { ...changes, ...found } } });
}

/** A link that opens the page with these settings. `pageUrl` is any address of the app. */
export function settingsLink(pageUrl: string, form: FormState): string {
  // These may stand in the part after "#" as they are, and a link people can read is one they trust.
  const hash = buildHash(PATHS.quiet, saveSettings(form)).replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/%3D/g, '=');
  return `${pageUrl.split('#')[0]}${hash}`;
}
