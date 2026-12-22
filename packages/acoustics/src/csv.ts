/**
 * A recording as a table: one row per second, for a spreadsheet or a script.
 *
 * It holds what the JSON file holds and reads back to the same recording. Lines that begin with
 * "#" say in words what each column is. The last of them carries what a table has no place for
 * (when, how the browser listened, the print's plan) as one packed word, so that a spreadsheet
 * can save the file again without breaking it apart.
 */

import { base64ToBytes, bytesToBase64 } from './base64.js';
import { DEFAULT_STRETCH_RANGE } from './ab.js';
import { clockFromMarks } from './clock.js';
import { toAnalysisSeries, traceImpulses } from './frames.js';
import { exportRecording, importRecording } from './recording.js';
import type { Recording } from './types.js';

export interface CsvColumn {
  name: string;
  /** What it holds, in plain words. */
  text: string;
}

const FAST_PER_SECOND = 8;

/** The columns, in order. The third-octave bands stand here as one entry; the file has a column for each. */
export const CSV_COLUMNS: readonly CsvColumn[] = [
  { name: 'second', text: 'Seconds since the recording began.' },
  { name: 'time_utc', text: 'Clock time of that second, in UTC.' },
  { name: 'printing', text: 'What the plan had printing then: normal, or the name of the quiet level. Empty without a plan and a marked time.' },
  { name: 'level_dba', text: 'Mean sound level of the second in dBFS(A): decibels below the loudest this phone can record, weighted like hearing. Not a true sound level; only differences count.' },
  { name: 'loudest_dba', text: 'The loudest eighth of the second, dBFS(A).' },
  { name: 'knocks', text: 'Knocks that began in this second: an eighth of a second at least 6 dB above the two seconds before it that is gone again within half a second.' },
  { name: 'tone_hz', text: 'Pitch of the tone that stood out most, in Hz. Empty when none did.' },
  { name: 'tone_db', text: 'How far that tone stood above the noise around it, dB.' },
  { name: 'overloaded', text: '1 when the sound was too loud for the microphone in this second.' },
  { name: 'dba_1 to dba_8', text: 'The eight eighths of the second, dBFS(A). Empty when the phone did not listen.' },
  { name: 'hz_50 to hz_10000', text: 'Level of each third-octave band, from low to high, in dBFS without weighting. Phones hear little below about 100 Hz.' },
];

const HEAD = '# Hush noise meter, one row per second. Levels only: no audio is in this file.';
const PACKED = '# settings ';

const cell = (value: number | undefined, digits: number): string => (value === undefined || value !== value ? '' : String(Number(value.toFixed(digits))));

export function recordingToCsv(recording: Recording): string {
  const { levels, bands, tones, clippedSeconds, plan, sync } = recording;
  if (Math.round(1 / recording.frameSeconds) !== FAST_PER_SECOND) throw new Error('only recordings with eight levels a second fit this table');
  const width = bands?.centresHz.length ?? 0;
  const toneCount = tones?.frequencyHz.length ?? 0;
  const packed = {
    ...(JSON.parse(
      exportRecording({
        ...recording,
        levels: new Float32Array(0),
        bands: bands && { ...bands, levels: new Float32Array(0) },
        tones: tones && { ...tones, frequencyHz: new Float32Array(0), prominenceDb: new Float32Array(0) },
      }),
    ) as object),
    counts: { levels: levels.length, bands: bands?.levels.length ?? 0, tones: toneCount },
  };
  const lines = [
    HEAD,
    ...CSV_COLUMNS.map((c) => `# ${c.name}: ${c.text}`),
    `${PACKED}${bytesToBase64(new TextEncoder().encode(JSON.stringify(packed)))}`,
    [...CSV_COLUMNS.slice(0, 9).map((c) => c.name), ...Array.from({ length: FAST_PER_SECOND }, (_, i) => `dba_${i + 1}`), ...(bands?.centresHz ?? []).map((hz) => `hz_${hz}`)].join(','),
  ];

  const means = toAnalysisSeries(recording).values;
  const start = Date.parse(recording.startedAt);
  const clock = plan && sync?.length ? clockFromMarks(sync, DEFAULT_STRETCH_RANGE) : null;
  const overloaded = new Set(clippedSeconds);
  const knocks = new Map<number, number>();
  for (const k of traceImpulses(recording) ?? []) knocks.set(Math.floor(k.timeSeconds), (knocks.get(Math.floor(k.timeSeconds)) ?? 0) + 1);
  const rows = Math.max(Math.ceil(levels.length / FAST_PER_SECOND), width > 0 ? Math.ceil(bands!.levels.length / width) : 0, toneCount);
  for (let s = 0; s < rows; s++) {
    const fast = Array.from({ length: FAST_PER_SECOND }, (_, i) => levels[s * FAST_PER_SECOND + i]);
    const heard = fast.filter((v): v is number => v !== undefined && v === v);
    const at = clock ? clock.planAt(s + 0.5) : NaN;
    const row = [
      String(s),
      start === start ? new Date(start + 1000 * s).toISOString().slice(0, 19) + 'Z' : '',
      plan?.segments.find((p) => at >= p.start && at < p.end)?.level ?? '',
      cell(means[s], 2),
      heard.length > 0 ? cell(Math.max(...heard), 2) : '',
      String(knocks.get(s) ?? 0),
      cell(tones?.frequencyHz[s], 0),
      cell(tones?.prominenceDb[s], 2),
      overloaded.has(s) ? '1' : '',
      ...fast.map((v) => cell(v, 2)),
    ];
    for (let b = 0; b < width; b++) row.push(cell(bands!.levels[s * width + b], 1));
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}

/** Whether a text is a table this module wrote, so that a file can be opened without asking what it is. */
export const isRecordingCsv = (text: string): boolean => /^\uFEFF?"?# Hush noise meter/.test(text);

/** Reads back what `recordingToCsv` wrote. Throws a sentence for the owner when a program in between changed the numbers. */
export function recordingFromCsv(text: string): Recording {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const settings = lines.map((l) => /^"?# settings ([A-Za-z0-9+/=]+)/.exec(l)?.[1]).find((l) => l !== undefined);
  const head = lines.findIndex((l) => l.startsWith('second,time_utc,'));
  if (!settings || head < 0) throw new Error('The lines at the top of this table are missing. Open the file as it was downloaded.');
  const packed = JSON.parse(new TextDecoder().decode(base64ToBytes(settings))) as { counts?: { levels: number; bands: number; tones: number } };
  const recording = importRecording(packed);
  const counts = packed.counts ?? { levels: 0, bands: 0, tones: 0 };
  const names = lines[head]!.split(',');
  const column = (name: string): number => names.indexOf(name);
  const fastAt = column('dba_1');
  const width = recording.bands?.centresHz.length ?? 0;
  const bandsAt = names.length - width;
  if (fastAt < 0 || (width > 0 && names[bandsAt] !== `hz_${recording.bands!.centresHz[0]}`)) throw new Error('Columns of this table are missing or were moved. Open the file as it was downloaded.');

  const levels = new Float32Array(counts.levels).fill(NaN);
  const bandLevels = new Float32Array(counts.bands).fill(NaN);
  const frequencyHz = new Float32Array(counts.tones).fill(NaN);
  const prominenceDb = new Float32Array(counts.tones).fill(NaN);
  const put = (into: Float32Array, index: number, value: string | undefined): void => {
    if (index >= into.length || value === undefined || value.trim() === '') return;
    const number = Number(value);
    if (number !== number) throw new Error(`"${value.trim()}" is not a number. Another program changed this table; open the file as it was downloaded.`);
    into[index] = number;
  };
  let expected = 0;
  for (const line of lines.slice(head + 1)) {
    if (line.trim() === '') continue;
    const cells = line.split(',');
    // A row that was deleted or sorted away would shift every level after it.
    if (Number(cells[0]) !== expected) throw new Error(`Row ${expected} of this table is missing. Open the file as it was downloaded.`);
    // Decimal commas would read as more columns with other numbers in them.
    if (cells.length !== names.length) throw new Error('Another program changed the numbers of this table. Open the file as it was downloaded.');
    for (let i = 0; i < FAST_PER_SECOND; i++) put(levels, expected * FAST_PER_SECOND + i, cells[fastAt + i]);
    for (let b = 0; b < width; b++) put(bandLevels, expected * width + b, cells[bandsAt + b]);
    put(frequencyHz, expected, cells[column('tone_hz')]);
    put(prominenceDb, expected, cells[column('tone_db')]);
    expected++;
  }
  if (expected * FAST_PER_SECOND < counts.levels) throw new Error('The end of this table is missing. Open the file as it was downloaded.');
  recording.levels = levels;
  if (recording.bands) recording.bands = { ...recording.bands, levels: bandLevels };
  if (recording.tones) recording.tones = { ...recording.tones, frequencyHz, prominenceDb };
  return recording;
}
