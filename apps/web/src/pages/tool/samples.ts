/**
 * Sample prints a visitor can try without a file of their own. They are this project's
 * own slices (Snapmaker Orca 2.4.3, stock U1 profiles), copied from `fixtures/corpus/`
 * into `public/samples/`; `samples.test.ts` keeps the copies and the numbers in step.
 */
export interface SamplePrint {
  fileName: string;
  /** Its name is in the dictionary of the tool. */
  id: 'four' | 'one' | 'levels';
  layers: number;
  toolChanges: number;
  /** Filament the slicer says it takes, prime tower included, rounded to a gram. */
  grams: number;
}
type SliceOnly = Omit<SamplePrint, 'id'>;

export const SAMPLE_PRINTS = [
  { fileName: 'quad-4t-pla.gcode.3mf', id: 'four', layers: 40, toolChanges: 120, grams: 21 },
  { fileName: 'box-1t-pla.gcode.3mf', id: 'one', layers: 130, toolChanges: 0, grams: 8 },
] as const satisfies readonly SamplePrint[];

/** The one-colour sample and the same box with the two settings of `docs/SLICE-QUIETER.md`, for the page that compares two files. From `fixtures/settings/`. */
export const SLICED_TWICE: readonly [SliceOnly, SliceOnly] = [
  SAMPLE_PRINTS[1],
  { fileName: 'box-1t-pla-quieter.gcode.3mf', layers: 130, toolChanges: 0, grams: 8 },
];

/** Only for measuring: long enough for blocks at all three levels. From `fixtures/levels/`. */
export const LEVELS_PRINT: SamplePrint = { fileName: 'boxes-1t-pla.gcode.3mf', id: 'levels', layers: 130, toolChanges: 0, grams: 16 };

export const sampleFailed = (status: number): string => `The sample could not be loaded (error ${status}).`;

/** Has its own words, not those of `PageError`: the start page imports this file, and must not wait for the whole dictionary of the tool. */
export class SampleError extends Error {
  constructor(readonly status: number) {
    super(sampleFailed(status));
    this.name = 'SampleError';
  }
}

/** Fetch a bundled sample from this site and hand it over as if it had been dropped. */
export async function fetchSample(sample: Pick<SamplePrint, 'fileName'>, signal: AbortSignal): Promise<File> {
  // Relative, like every other asset: the build must work from any path.
  const response = await fetch(`./samples/${sample.fileName}`, { signal });
  if (!response.ok) throw new SampleError(response.status);
  return new File([await response.blob()], sample.fileName);
}
