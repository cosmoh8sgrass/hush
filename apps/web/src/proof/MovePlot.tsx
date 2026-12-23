import type { QuietPolicy } from '@u1-hush/core';
import { useEffect, useRef } from 'react';
import { useWidth } from '../lib/hooks';
import { OVER, type Count } from './audit';

/** Red, green and blue of a dot, by its mark: within, over, not judged. The panel is dark in both themes. */
const COLOURS = [
  [88, 164, 255],
  [255, 190, 92],
  [128, 139, 184],
] as const;
/** mm/s at the top of the picture, and at the lines across it. */
const TOP = 520;
const SCALE = [100, 200, 300, 400, 500];
const APPEAR_MS = 900;
const FALL_MS = 1100;
/** This few moves over a limit get a ring each, because a single dot is easy to miss. */
const FEW = 40;

interface MovePlotProps {
  title: string;
  count: Count | null;
  /** The same moves before the change. The dots start there and come down. */
  from?: Count | null;
  limits: QuietPolicy;
  /** How much of the picture is drawn, for the figures next to it. */
  onDrawn: (share: number) => void;
}

const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const at = (speed: number): string => `${(speed / TOP) * 100}%`;

/** One dot for each planned move, from the first on the left to the last on the right, as high as it is fast. */
export function MovePlot({ title, count, from = null, limits, onDrawn }: MovePlotProps) {
  const [box, width] = useWidth<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const tell = useRef(onDrawn);
  tell.current = onDrawn;
  /** The last count shown to the end, so that a new width draws it without playing it again. */
  const played = useRef<Count | null>(null);

  useEffect(() => {
    const target = canvas.current;
    if (!target || width === 0) return;
    const scale = Math.min(2, devicePixelRatio || 1);
    target.width = Math.round(width * scale);
    target.height = Math.round(target.clientHeight * scale);
    if (!count) return;

    const g = target.getContext('2d')!;
    const { width: w, height: h } = target;
    const picture = g.createImageData(w, h);
    const pixels = picture.data;
    const total = count.speeds.length;
    const before = from?.speeds.length === total ? from : count;
    /** Many moves share a column; the more there are, the fainter each is. */
    const strength = Math.min(235, Math.max(72, (1300 * w) / total / scale));
    const size = Math.round(scale) + 1;
    const xOf = (i: number): number => Math.floor((i / total) * (w - size));
    const yOf = (speed: number): number => Math.floor((1 - Math.min(speed, TOP) / TOP) * (h - size));

    const dot = (x: number, y: number, [red, green, blue]: readonly [number, number, number]): void => {
      for (let row = y; row < y + size; row++) {
        for (let p = (row * w + x) * 4; p < (row * w + x + size) * 4; p += 4) {
          pixels[p] = red;
          pixels[p + 1] = green;
          pixels[p + 2] = blue;
          pixels[p + 3] = Math.min(255, pixels[p + 3]! + strength);
        }
      }
    };
    const draw = (share: number): void => {
      pixels.fill(0);
      const last = from ? total : Math.round(total * share);
      for (let i = 0; i < last; i++) {
        // They come down from the left, each in half of the time.
        const t = from ? ease(Math.min(1, Math.max(0, share * 2 - i / total))) : 1;
        const mark = t < 0.5 ? before.marks[i]! : count.marks[i]!;
        dot(xOf(i), yOf(before.speeds[i]! + (count.speeds[i]! - before.speeds[i]!) * t), COLOURS[mark as 0 | 1 | 2]);
      }
      g.putImageData(picture, 0, 0);
      if (share === 1 && count.over > 0 && count.over <= FEW) {
        g.strokeStyle = '#ffbe5c';
        g.lineWidth = 2 * scale;
        count.marks.forEach((mark, i) => {
          if (mark !== OVER) return;
          g.beginPath();
          g.arc(Math.max(9 * scale, xOf(i)), yOf(count.speeds[i]!) + size / 2, 8 * scale, 0, 2 * Math.PI);
          g.stroke();
        });
      }
      tell.current(share);
    };

    if (calm() || played.current === count) {
      draw(1);
      played.current = count;
      return;
    }
    const length = from ? FALL_MS : APPEAR_MS;
    let began = 0;
    let frame = requestAnimationFrame(function next(time) {
      began ||= time;
      const share = Math.min(1, (time - began) / length);
      draw(share);
      if (share < 1) frame = requestAnimationFrame(next);
      else played.current = count;
    });
    return () => cancelAnimationFrame(frame);
  }, [count, from, width]);

  return (
    <div className="moves">
      <h3>{title}</h3>
      <div ref={box} className="moves__field" aria-hidden="true">
        {SCALE.map((speed) => (
          <span key={speed} className="moves__line" style={{ bottom: at(speed) }}>
            {speed}
            {speed === 500 ? ' mm/s' : ''}
          </span>
        ))}
        <canvas ref={canvas} />
        <span className="moves__limit" style={{ bottom: at(limits.travelSpeed!) }}>
          <span>Travel limit {limits.travelSpeed}</span>
        </span>
        <span className="moves__limit" style={{ bottom: at(limits.printSpeed!) }}>
          <span>Print limit {limits.printSpeed}</span>
        </span>
      </div>
    </div>
  );
}
