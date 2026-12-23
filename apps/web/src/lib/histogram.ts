/**
 * The simulator reports histograms as upper bin edges plus one count per bin. A phone
 * screen cannot show twenty bins of two series each, so the charts merge neighbours
 * into wider bands. Sums are preserved: a band's value is the total of the bins in it.
 */

export interface Band {
  lower: number;
  /** `null` for an overflow band with no upper edge. */
  upper: number | null;
  /** One value per series, in the order the series were given. */
  values: number[];
}

/**
 * Pair each bin with its lower edge. A series may carry one more value than there are
 * edges; the extra value is everything above the last edge.
 */
export function toBands(edges: readonly number[], series: ReadonlyArray<readonly number[]>): Band[] {
  const longest = Math.max(0, ...series.map((s) => s.length));
  const count = Math.min(Math.max(edges.length, longest), edges.length + 1);
  const bands: Band[] = [];
  for (let i = 0; i < count; i += 1) {
    const lower = i === 0 ? 0 : (edges[i - 1] ?? 0);
    const upper = edges[i] ?? null;
    bands.push({ lower, upper, values: series.map((s) => clean(s[i])) });
  }
  return bands;
}

function clean(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}

/** 1, 2, 2.5 or 5 and any number of zeros: what an axis is read by. */
function isRound(value: number): boolean {
  return [1, 2, 2.5, 5].includes(value / 10 ** Math.floor(Math.log10(value)));
}

/**
 * Merge neighbours, from the low end, until at most `maxBands` remain, or as close to that as
 * round numbers allow. A stretch in `whole` becomes one band with nothing else in it.
 */
export function mergeBands(bands: readonly Band[], maxBands: number, whole: ReadonlyArray<{ from: number; to: number }> = []): Band[] {
  const limit = Math.max(1, Math.floor(maxBands));
  const stretch = bands.map(({ lower, upper }) => whole.findIndex(({ from, to }) => lower >= from && upper !== null && upper <= to));
  const groupsOf = (size: number): Band[][] => {
    const groups: Band[][] = [];
    bands.forEach((band, i) => {
      if (i === 0 || stretch[i] !== stretch[i - 1] || (stretch[i] === -1 && i % size === 0)) groups.push([]);
      groups[groups.length - 1]?.push(band);
    });
    return groups;
  };
  let size = 1;
  while (size < bands.length && (groupsOf(size).length > limit || !isRound(bands[size - 1]?.upper ?? 1))) size += 1;
  const merged: Band[] = [];
  for (const group of groupsOf(size)) {
    const first = group[0];
    const last = group[group.length - 1];
    if (!first || !last) continue;
    merged.push({
      lower: first.lower,
      upper: last.upper,
      values: first.values.map((_, s) => group.reduce((sum, b) => sum + (b.values[s] ?? 0), 0)),
    });
  }
  return merged;
}

/**
 * Drop bands at the fast end that are empty in every series, so the chart does not spend
 * half its width on nothing. Bands up to `keepThrough` stay, so a cap line always has a
 * band to sit in.
 */
export function trimEmptyTail(bands: readonly Band[], keepThrough = 0): Band[] {
  let end = bands.length;
  while (end > 1) {
    const band = bands[end - 1];
    if (!band) break;
    const empty = band.values.every((v) => v === 0);
    if (!empty || band.lower < keepThrough) break;
    end -= 1;
  }
  return bands.slice(0, end);
}

/**
 * Where a value sits on an axis that gives every band the same width, in band units:
 * 2.5 is the middle of the third band. Used to place cap lines on unevenly spaced bins.
 */
export function bandPosition(bands: readonly Band[], value: number): number {
  for (let i = 0; i < bands.length; i += 1) {
    const band = bands[i];
    if (!band) continue;
    if (band.upper === null) return i + 0.5;
    if (value <= band.upper) {
      const span = band.upper - band.lower;
      return i + (span > 0 ? Math.max(0, value - band.lower) / span : 0);
    }
  }
  return bands.length;
}

export function seriesTotal(bands: readonly Band[], series: number): number {
  return bands.reduce((sum, b) => sum + (b.values[series] ?? 0), 0);
}

export function maxValue(bands: readonly Band[]): number {
  return bands.reduce((max, b) => Math.max(max, ...b.values), 0);
}
