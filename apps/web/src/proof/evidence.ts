import type { QuietLevelId } from '../engine/types';

/** Totals of one run of `verify/matrix.sh`, named as in its JSON file. */
interface MatrixTotals {
  files: number;
  runs: number;
  accepted: number;
  movesChecked: number;
  aboveCapsInInput: number;
  capViolations: number;
  normalLayersCompared: number;
  normalLayersDifferent: number;
  unhushIdentical: number;
  worstTotalError: { run: string; seconds: number; pct: number; firmwareTotal: number };
}

/** What Snapmaker's firmware code counted in one sample made quiet from start to end. */
export interface FirmwareCount {
  input: string;
  level: QuietLevelId;
  moves: number;
  overAsSliced: number;
  overQuiet: number;
  /** First layer to the end of the print, heating not counted. */
  slicedSeconds: number;
  quietSeconds: number;
}

export interface Evidence {
  /** Commit of Snapmaker's `u1-klipper`. */
  firmware: string;
  /** The committed samples, which CI runs on every push. */
  samples: MatrixTotals;
  /** The wider set of sliced files. */
  wider: MatrixTotals;
  /** Made-up files the engine was tried on, from docs/ARCHITECTURE.md. */
  fuzzed: number;
  /** Files broken on purpose, one for each check. */
  spoiled: { files: number; caught: number };
  /** Mean dock motion of a tool change. */
  dockSeconds: { stock: number; night: number };
  whole: FirmwareCount[];
}
