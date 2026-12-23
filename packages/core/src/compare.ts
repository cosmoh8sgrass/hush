/**
 * Two prints held against each other: every figure side by side, and which of them is the calmer
 * one. All of it is planned motion. How loud a jolt or a fast move is on a real U1 has not been
 * measured, so nothing here weighs one kind of noise against another.
 */
import { joltSources, type JoltSource } from './jolts.js';
import { FAST_SPEED, type Profile } from './profile.js';
import { duration, percent, whole } from './words.js';

export type Pair<T> = readonly [T, T];

/** One figure of both prints. */
export interface ComparedRow {
  /** "jolts", "jolts/infill", "above/200". */
  id: string;
  label: string;
  /** Part of the row above it. */
  part: boolean;
  values: Pair<number>;
  /** The same as people read them. */
  texts: Pair<string>;
  /** "+6 min (+25 %)", "-3,412 (-98 %)", or "same". */
  difference: string;
}

type Unit = (value: number) => string;

interface Row {
  id: string;
  label: string;
  part?: boolean;
  value: (p: Profile) => number | null;
  unit: Unit;
}

const orNone = (unit: Unit): Unit => (value) => (value === 0 ? 'none' : unit(value));
const speed = orNone((value) => `${whole(value)} mm/s`);
const accel = orNone((value) => `${whole(value)} mm/s²`);
const time = orNone(duration);
const grams: Unit = (value) => `${whole(value)} g`;
const share: Unit = (value) => `${Math.round(value * 100)} %`;

/** "-100 %" is kept for what is gone altogether. */
const partOf = (part: number): string => (part > 99 && part < 100 ? `${Math.min(99.9, part).toFixed(1)} %` : percent(part));

function differenceOf([before, after]: Pair<number>, unit: Unit): string {
  if (unit(before) === unit(after)) return 'same';
  const sign = after > before ? '+' : '-';
  const change = `${sign}${unit(Math.abs(after - before))}`;
  // A share of a share says nothing, and neither does "+2,979 %" of a few seconds.
  if (unit === share) return `${change.replace(' %', '')} points`;
  const part = (100 * Math.abs(after - before)) / before;
  // Nor does a share that rounds to nothing.
  return part > 999 || part < 0.05 ? change : `${change} (${sign}${partOf(part)})`;
}

/** What makes less than this share of the jolts of both prints is left out. */
const SMALL_SOURCE = 0.05;

function joltRows(pair: Pair<Profile>): Row[] {
  const most = (id: JoltSource): number => Math.max(...pair.map((p) => p.joltsBy[id] ?? 0));
  return joltSources({ ...pair[0].joltsBy, ...pair[1].joltsBy })
    .filter(({ id }) => pair.some((p) => (p.joltsBy[id] ?? 0) > SMALL_SOURCE * p.hardStarts))
    .sort((a, b) => most(b.id) - most(a.id))
    .map(({ id, name }) => ({ id: `jolts/${id}`, label: name.toLowerCase(), part: true, value: (p) => p.joltsBy[id] ?? 0, unit: whole }));
}

/** Every figure of two prints whose `above` is of the same speeds. What neither of them has is left out. */
export function comparedRows(pair: Pair<Profile>): ComparedRow[] {
  const rows: Row[] = [
    { id: 'time', label: 'Time', value: (p) => p.time, unit: time },
    { id: 'time/printing', label: 'printing', part: true, value: (p) => p.printTime, unit: time },
    { id: 'time/travelling', label: 'travelling', part: true, value: (p) => p.travelTime, unit: time },
    { id: 'time/tool-changes', label: 'tool changes', part: true, value: (p) => p.toolChangeTime, unit: time },
    { id: 'time/waiting', label: 'waiting', part: true, value: (p) => p.waitTime, unit: time },
    { id: 'filament', label: 'Filament', value: (p) => p.filament, unit: grams },
    { id: 'layers', label: 'Layers', value: (p) => p.layers, unit: whole },
    { id: 'tool-changes', label: 'Tool changes', value: (p) => p.toolChanges, unit: whole },
    { id: 'top/printing', label: 'Top speed, printing', value: (p) => p.topPrint, unit: speed },
    { id: 'top/travelling', label: 'Top speed, travelling', value: (p) => p.topTravel, unit: speed },
    { id: 'top/printer', label: "printer's own moves", part: true, value: (p) => p.topFirmware, unit: speed },
    { id: 'accel', label: 'Highest acceleration', value: (p) => p.topAccel, unit: accel },
    { id: 'accel/printer', label: "printer's own moves", part: true, value: (p) => p.topFirmwareAccel, unit: accel },
    { id: 'accel/bed', label: 'Highest Z acceleration', value: (p) => p.topZAccel, unit: accel },
    { id: 'hops', label: 'Hops of the bed', value: (p) => p.bedHops, unit: whole },
    { id: 'jolts', label: 'Jolts', value: (p) => p.hardStarts, unit: whole },
    ...joltRows(pair),
    ...pair[0].above.map((at, i): Row => ({ id: `above/${at.speed}`, label: `Time above ${whole(at.speed)} mm/s`, value: (p) => p.above[i]?.seconds ?? 0, unit: time })),
    { id: 'fan/part', label: 'Part fan, on average', value: (p) => p.partFan, unit: share },
    { id: 'fan/auxiliary', label: 'Auxiliary fan, on average', value: (p) => p.auxFan, unit: share },
  ];
  return rows.flatMap(({ id, label, part = false, value, unit }) => {
    const [a, b] = [value(pair[0]), value(pair[1])];
    // One file that states its filament says nothing about the other.
    if (a === null || b === null || (a === 0 && b === 0)) return [];
    return { id, label, part, values: [a, b] as const, texts: [unit(a), unit(b)] as const, difference: differenceOf([a, b], unit) };
  });
}

/** Less than this share of the larger figure is no difference an owner would choose by. */
const WORTH = 0.1;

interface Noise {
  value: (p: Profile) => number;
  /** The smallest difference that counts, given the minutes of the shorter print. */
  floor: (minutes: number) => number;
  /** "35 % fewer jolts", or "no jolts instead of 1,203". */
  words: (part: string | null, other: number) => string;
}

const counted = (many: string): Noise['words'] => (part, other) => (part === null ? `no ${many} instead of ${whole(other)}` : `${part} fewer ${many}`);

const NOISES: readonly Noise[] = [
  // One more in two minutes.
  { value: (p) => p.hardStarts, floor: (minutes) => minutes / 2, words: counted('jolts') },
  {
    value: (p) => p.fastTime,
    floor: (minutes) => minutes * 60 * 0.02,
    words: (part, other) => (part === null ? `no time above ${FAST_SPEED} mm/s instead of ${duration(other)}` : `${part} less time above ${FAST_SPEED} mm/s`),
  },
  { value: (p) => p.bedHops, floor: (minutes) => minutes / 2, words: counted('hops of the bed') },
  { value: (p) => p.toolChanges, floor: () => 2, words: counted('tool changes') },
];

const listed = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** What the calmer print costs: ", for 6 min more", ", and it is 6 min shorter". */
function costOf(calm: Profile, other: Profile): string {
  const seconds = calm.time - other.time;
  const matters = Math.abs(seconds) >= 60 && Math.abs(seconds) >= 0.02 * other.time;
  const weight = calm.filament === null || other.filament === null ? 0 : calm.filament - other.filament;
  const plastic = Math.abs(weight) >= 1 && Math.abs(weight) >= 0.02 * (other.filament as number) ? `${grams(Math.abs(weight))} ${weight > 0 ? 'more' : 'less'} filament` : null;
  if (!matters) return `, in about the same time${plastic === null ? '' : ` and with ${plastic}`}`;
  if (seconds < 0) return `, and it is ${duration(seconds)} shorter${plastic === null ? '' : `, with ${plastic}`}`;
  return `, for ${duration(seconds)} more${plastic === null ? '' : ` and ${plastic}`}`;
}

export interface CalmerPrint {
  /** The calmer one, or null when each is calmer in its own way. */
  calmer: 0 | 1 | null;
  /** One sentence that says so, and what it costs. */
  words: string;
}

/**
 * Which print is the calmer one, or null when they differ too little to choose by. It takes a print
 * that has clearly less of something and nothing clearly more: whether many hops are worse than
 * many jolts is for the ears, not for this file.
 */
export function calmerPrint(names: Pair<string>, pair: Pair<Profile>): CalmerPrint | null {
  // A file that prints nothing is quiet, but not a calmer print.
  if (pair.some((p) => p.printTime === 0)) return null;
  const minutes = Math.min(pair[0].time, pair[1].time) / 60;
  const less: [string[], string[]] = [[], []];
  for (const { value, floor, words } of NOISES) {
    const [a, b] = [value(pair[0]), value(pair[1])];
    const [low, high] = [Math.min(a, b), Math.max(a, b)];
    if (high - low < floor(minutes) || high - low < WORTH * high) continue;
    less[a < b ? 0 : 1].push(words(low === 0 ? null : partOf((100 * (high - low)) / high), high));
  }
  if (less[0].length === 0 && less[1].length === 0) return null;
  if (less[0].length > 0 && less[1].length > 0) {
    return { calmer: null, words: `Neither is calmer in every way: ${names[0]} has ${listed(less[0])}, ${names[1]} has ${listed(less[1])}.` };
  }
  const calmer = less[0].length > 0 ? 0 : 1;
  return { calmer, words: `${names[calmer]} is the calmer print: ${listed(less[calmer])}${costOf(pair[calmer], pair[1 - calmer] as Profile)}.` };
}

/** What a reader has to know before believing the figures. */
export function comparedNotes(names: Pair<string>, pair: Pair<Profile>): string[] {
  const notes: string[] = [];
  const [a, b] = pair;
  // The same model sliced with other layers can end up to a layer higher or lower.
  if (Math.abs(a.height - b.height) > Math.max(a.layerHeight, b.layerHeight) + 1e-6) {
    notes.push(`The two are not equally high (${Number(a.height.toFixed(2))} and ${Number(b.height.toFixed(2))} mm), so this is not one model sliced two ways.`);
  }
  // The sentence above goes by the whole print. A long one can have more jolts and fewer in any hour of the night.
  const rates = pair.map((p) => p.hardStarts / (p.time / 60)) as [number, number];
  const busier = rates[0] > rates[1] ? 0 : 1;
  const [high, low] = [rates[busier], rates[1 - busier] as number];
  if (high - low >= WORTH * high && high >= 1 && (pair[busier].hardStarts < (pair[1 - busier] as Profile).hardStarts)) {
    notes.push(`Minute by minute ${names[busier]} jolts more often: ${whole(high)} times a minute, ${names[1 - busier]} ${whole(low)}.`);
  }
  pair.forEach((p, i) => {
    if (p.printTime === 0) return void notes.push(`${names[i]} prints nothing, so there is nothing to compare it by.`);
    if (!p.isU1) notes.push(`${names[i]} was not sliced for a Snapmaker U1. Its numbers are what a U1 would make of it.`);
    if (!p.complete) notes.push(`${names[i]} breaks off before the end of its print, so its figures are too low. Export it again.`);
    if (p.wait !== null) notes.push(`${names[i]} waits ${duration(p.wait)} before it begins. That is not counted here.`);
  });
  return notes;
}

/** Of no use to an owner who asks why two prints differ: names, colours, prices, pictures and whole programs. */
const NOT_A_SETTING = /_gcode$|_ids?$|colou?r|_cost$|thumbnail|inherits|compatible|different_settings|_profile$|^(print_)?host|_notes$|^post_process/;

/** One value where a list says the same for every toolhead. */
function plainValue(value: string): string {
  const parts = value.split(/[,;]/).map((part) => part.trim().replace(/^"(.*)"$/, '$1'));
  return parts.every((part) => part === parts[0]) ? (parts[0] as string) : parts.join(', ');
}

export interface SettingChange {
  /** "Internal solid infill pattern". */
  name: string;
  values: Pair<string>;
}

/** The slicer settings two files do not share, by what the files say. A setting only one of them knows comes from another version of the slicer and is left out. */
export function settingsThatDiffer(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): SettingChange[] {
  return Object.keys(a).flatMap((key) => {
    const other = b[key];
    if (other === undefined || other === a[key] || NOT_A_SETTING.test(key)) return [];
    const values: Pair<string> = [plainValue(a[key] as string), plainValue(other)];
    if (values[0] === values[1]) return [];
    const name = key.replaceAll('_', ' ');
    return { name: name.charAt(0).toUpperCase() + name.slice(1), values };
  });
}
