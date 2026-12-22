import { TOP_SPEED } from './ridges';

type Colour = readonly [red: number, green: number, blue: number];

export interface Palette {
  /** Hill colours from the horizon to the front. */
  hills: readonly Colour[];
  /** What the air between the hills is tinted with. */
  haze: Colour;
}

export const PALETTES = {
  night: {
    hills: [[176, 184, 255], [126, 140, 250], [82, 100, 230], [48, 64, 196], [27, 38, 146], [14, 21, 96], [7, 11, 54]],
    haze: [208, 212, 255],
  },
  /** Nothing brighter than white text can stand on: for the strips that hold a page's title. */
  deep: {
    hills: [[62, 80, 220], [48, 64, 200], [35, 48, 168], [23, 33, 128], [14, 21, 92], [9, 13, 60]],
    haze: [74, 94, 232],
  },
  dusk: {
    hills: [[238, 170, 204], [196, 134, 226], [140, 104, 226], [92, 78, 206], [54, 50, 160], [28, 28, 108], [12, 14, 62]],
    haze: [255, 206, 196],
  },
  dawn: {
    hills: [[255, 205, 178], [249, 170, 168], [220, 138, 186], [164, 112, 204], [104, 86, 196], [58, 56, 158], [24, 26, 96]],
    haze: [255, 232, 204],
  },
} satisfies Record<string, Palette>;

export type PaletteName = keyof typeof PALETTES;

export interface Lie {
  /** Height of the farthest hill's foot, as a share of the picture. */
  horizon: number;
  /** Height of the nearest hill's foot. */
  front: number;
  /** Height a hill of `TOP_SPEED` has at the horizon and at the front, as shares of the picture. */
  tall: readonly [far: number, near: number];
}

const mix = (a: Colour, b: Colour, t: number): Colour => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: Colour): string => `rgb(${c.map(Math.round).join(' ')})`;

function hillColour(palette: Palette, depth: number): Colour {
  const at = depth * (palette.hills.length - 1);
  const k = Math.min(palette.hills.length - 2, Math.floor(at));
  return mix(palette.hills[k]!, palette.hills[k + 1]!, at - k);
}

/** Where hill `i` of `count` lies, and how much of its layer fits the width. Nearer hills are larger. */
export function placeHill(i: number, count: number, width: number, height: number, lie: Lie): { foot: number; unit: number; from: number; share: number } {
  const depth = count === 1 ? 1 : i / (count - 1);
  // A narrow picture shows less of each layer instead of squeezing it into spikes.
  const share = Math.min(1, Math.max(0.3, width / 1200)) / (1.15 + 1.9 * depth);
  return {
    foot: height * (lie.horizon + (lie.front - lie.horizon) * depth ** 1.2),
    unit: (height * (lie.tall[0] + (lie.tall[1] - lie.tall[0]) * depth)) / TOP_SPEED,
    // An arbitrary but fixed stretch of each layer, so the hills do not line up.
    from: (1 - share) * ((i * 0.41 + 0.13) % 1),
    share,
  };
}

export function speedAt(speeds: Float32Array, share: number): number {
  const at = Math.min(1, Math.max(0, share)) * (speeds.length - 1);
  const k = Math.floor(at);
  const next = speeds[Math.min(speeds.length - 1, k + 1)]!;
  return speeds[k]! + (next - speeds[k]!) * (at - k);
}

export function drawHills(g: CanvasRenderingContext2D, width: number, height: number, hills: readonly Float32Array[], palette: Palette, lie: Lie): void {
  hills.forEach((speeds, i) => {
    const depth = hills.length === 1 ? 1 : i / (hills.length - 1);
    const { foot, unit, from, share } = placeHill(i, hills.length, width, height, lie);
    g.beginPath();
    g.moveTo(-2, height + 2);
    for (let x = -2; x <= width + 2; x += 1.5) g.lineTo(x, foot - speedAt(speeds, from + (x / width) * share) * unit);
    g.lineTo(width + 2, height + 2);
    g.closePath();
    const colour = hillColour(palette, depth);
    const shade = g.createLinearGradient(0, foot - TOP_SPEED * 0.8 * unit, 0, foot + height * 0.07);
    shade.addColorStop(0, css(colour));
    shade.addColorStop(1, css(mix(colour, palette.haze, 0.55 * (1 - depth) ** 2 + 0.07)));
    g.fillStyle = shade;
    g.fill();
  });
}

/** The same stars on every visit: a fixed seed. */
export function drawStars(g: CanvasRenderingContext2D, width: number, height: number, count: number): void {
  let seed = 11;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const [x, y, size] = [random() * width, random() ** 1.4 * height, random()];
    g.beginPath();
    g.arc(x, y, size > 0.93 ? 1.25 : 0.8, 0, 2 * Math.PI);
    g.fillStyle = `rgb(255 255 255 / ${0.12 + 0.75 * size ** 3})`;
    g.fill();
  }
}
