/**
 * Sample prints a visitor can try without a file of their own. They are this project's
 * own slices (Snapmaker Orca 2.4.3, stock U1 profiles), copied from `fixtures/corpus/`
 * into `public/samples/`; `samples.test.ts` keeps the copies and the numbers in step.
 */
export interface SamplePrint {
  fileName: string;
  title: string;
  layers: number;
  toolChanges: number;
  /** Filament the slicer says it takes, prime tower included, rounded to a gram. */
  grams: number;
}

export const SAMPLE_PRINTS: readonly SamplePrint[] = [
  { fileName: 'quad-4t-pla.gcode.3mf', title: 'Four-colour sample', layers: 40, toolChanges: 120, grams: 21 },
  { fileName: 'box-1t-pla.gcode.3mf', title: 'One-colour sample', layers: 130, toolChanges: 0, grams: 8 },
];

/** The one-colour sample and the same box with the two settings of `docs/SLICE-QUIETER.md`, for the page that compares two files. From `fixtures/settings/`. */
export const SLICED_TWICE: readonly [SamplePrint, SamplePrint] = [
  SAMPLE_PRINTS[1] as SamplePrint,
  { fileName: 'box-1t-pla-quieter.gcode.3mf', title: 'One-colour sample, sliced quieter', layers: 130, toolChanges: 0, grams: 8 },
];

/** Only for measuring: long enough for blocks at all three levels. From `fixtures/levels/`. */
export const LEVELS_PRINT: SamplePrint = { fileName: 'boxes-1t-pla.gcode.3mf', title: 'Print for comparing levels', layers: 130, toolChanges: 0, grams: 16 };

export function sampleDetail(sample: SamplePrint): string {
  const changes = sample.toolChanges === 0 ? 'no tool changes' : `${sample.toolChanges} tool changes`;
  return `${sample.layers} layers, ${changes}`;
}

/** Fetch a bundled sample from this site and hand it over as if it had been dropped. */
export async function fetchSample(sample: SamplePrint, signal: AbortSignal): Promise<File> {
  // Relative, like every other asset: the build must work from any path.
  const response = await fetch(`./samples/${sample.fileName}`, { signal });
  if (!response.ok) throw new Error(`The sample could not be loaded (error ${response.status}).`);
  return new File([await response.blob()], sample.fileName);
}
