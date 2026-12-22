import { clockMinutes } from './format';
import type { Axis } from './axis';

type Colour = readonly [number, number, number];

/** The sky at a time of day, in minutes after midnight. Darkest at the ends. */
const SKY: ReadonlyArray<readonly [number, Colour]> = [
  [0, [13, 21, 96]],
  [270, [18, 30, 122]],
  [345, [60, 66, 190]],
  [390, [178, 120, 205]],
  [430, [255, 190, 160]],
  [500, [169, 200, 248]],
  [720, [127, 176, 245]],
  [990, [150, 180, 248]],
  [1065, [232, 158, 176]],
  [1110, [140, 85, 196]],
  [1170, [58, 56, 176]],
  [1260, [24, 36, 138]],
  [1440, [13, 21, 96]],
];

export function skyAt(minutes: number): string {
  const i = SKY.findIndex(([at]) => at > minutes);
  const [from, a] = SKY[i === -1 ? SKY.length - 2 : i - 1]!;
  const [to, b] = SKY[i === -1 ? SKY.length - 1 : i]!;
  const f = (minutes - from) / (to - from);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k]! - v) * f)).join(' ')})`;
}

/** The sky over a stretch of real time, as a CSS gradient from left to right. */
export function skyOver(axis: Axis, utcOffsetMinutes: number): string {
  const first = clockMinutes(axis.from, utcOffsetMinutes);
  const length = (axis.to - axis.from) / 60_000;
  const stops = [`${skyAt(first)} 0%`];
  for (let day = 0; day * 1440 < first + length; day += 1) {
    for (const [at] of SKY.slice(1)) {
      const share = (day * 1440 + at - first) / length;
      if (share > 0 && share < 1) stops.push(`${skyAt(at % 1440)} ${(share * 100).toFixed(2)}%`);
    }
  }
  stops.push(`${skyAt((first + length) % 1440)} 100%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
