/** One of the two files, and the plate that is wanted from it. */
export interface Pick {
  file: File;
  plate?: string;
}
export type Picks = readonly [Pick | null, Pick | null];

let kept: Picks = [null, null];

/** The files of the last visit to the page. They are planned again in a moment, so only the files are kept. */
export const keptPicks = (): Picks => kept;
export function keepPicks(picks: Picks): void {
  kept = picks;
}

/** What the page holds once `files` were dropped on it: two files are a new pair, one fills the free place or takes the second. */
export function withFiles(picks: Picks, files: readonly File[]): Picks {
  const [first, second] = files;
  if (!first) return picks;
  if (second) return [{ file: first }, { file: second }];
  return picks[0] === null ? [{ file: first }, picks[1]] : [picks[0], { file: first }];
}

/** What the two are called next to each other. Two exports of one model often have the same name. */
export function namesOf([a, b]: readonly [Pick, Pick], plates: readonly [string | null, string | null]): [string, string] {
  if (a.file.name !== b.file.name) return [a.file.name, b.file.name];
  if (plates[0] !== null && plates[1] !== null && plates[0] !== plates[1]) return [plates[0], plates[1]];
  return [`${a.file.name} (first)`, `${b.file.name} (second)`];
}

/** "plate 2" for "Metadata/plate_2.gcode". */
export const plateName = (name: string): string => (name.split('/').pop() as string).replace(/\.gcode$/, '').replaceAll('_', ' ');
