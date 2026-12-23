/** One side of the replay as a drawing: on the page, and in the video that can be saved of it. */
import { TRACE_KIND, type MotionTrace } from '@u1-hush/sim';
import { boundsOf, headAt, moveCount, moveIndexAt, segmentOf, type Bounds } from './motion';

/** Top of the colour scale: the fastest a stock U1 profile travels, mm/s. */
export const TOP_SPEED = 500;
/** `lava/printer.cfg` `xy_park_position` of the four toolheads, mm. */
const DOCK_X = [35, 102.7, 170.2, 237.7];
const DOCK_Y = 332.2;
/** Moves this far back go to the docks: the bed is 270 mm deep. */
const BEHIND_BED_Y = 300;

/** The colours and the font of a drawing. */
export interface Ink {
  /** Slow, middle and fast, as red, green and blue. */
  ramp: readonly [number[], number[], number[]];
  head: string;
  ground: string;
  dock: { line: string; fill: string; text: string; font: string };
  /** Changes with the colours of the lines. */
  key: string;
}

function rgb(hex: string): number[] {
  const n = parseInt(hex.trim().slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The page's colours where `element` stands. */
export function inkOf(element: Element): Ink {
  const style = getComputedStyle(element);
  const pick = (name: string): string => style.getPropertyValue(name).trim();
  return {
    ramp: [rgb(pick('--speed-low')), rgb(pick('--speed-mid')), rgb(pick('--speed-high'))],
    head: pick('--text'),
    ground: pick('--surface'),
    dock: { line: pick('--axis'), fill: pick('--bg-tint'), text: pick('--text-2'), font: pick('--font-sans') },
    key: pick('--speed-high') + pick('--surface'),
  };
}

function rampColour({ ramp: [low, mid, high] }: Ink, speed: number): string {
  const share = Math.min(1, Math.max(0, speed / TOP_SPEED)) * 2;
  const [a, b, u] = share < 1 ? [low, mid, share] : [mid, high, share - 1];
  return `rgb(${a.map((v, i) => Math.round(v + ((b[i] as number) - v) * u)).join(' ')})`;
}

export type View = Bounds & { docks: boolean };

/** No closer than this, mm: a few moves in one corner would be a picture of nothing. */
const CLOSEST = 30;

/** The part of the machine both sides show: everything the head visits, docks included when it goes there. `aspect` is width by height. */
export function viewOf(trace: MotionTrace, aspect = 1): View {
  const b = boundsOf(trace);
  const docks = b.maxY > BEHIND_BED_Y;
  if (docks) {
    b.minX = Math.min(b.minX, (DOCK_X[0] as number) - 22);
    b.maxX = Math.max(b.maxX, (DOCK_X[3] as number) + 22);
    b.maxY = DOCK_Y + 14;
  }
  const pad = 0.04 * Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const height = Math.max(CLOSEST, (b.maxX - b.minX + 2 * pad) / aspect, b.maxY - b.minY + 2 * pad);
  const width = height * aspect;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return { minX: cx - width / 2, maxX: cx + width / 2, minY: cy - height / 2, maxY: cy + height / 2, docks };
}

export interface Paper {
  /** Canvas pixels. The shape is that of the view. */
  width: number;
  height: number;
  /** Canvas pixels per drawing unit: the width of a thin line. */
  dot: number;
}

/** Draws one side. Finished moves stay on a second canvas, so a frame costs one head and the moves since the last one. */
export class Lane {
  private readonly trail = document.createElement('canvas');
  private drawn = 0;
  private made = '';

  constructor(
    private readonly trace: MotionTrace,
    private readonly view: View,
  ) {}

  /** The side `t` seconds into its trace, from the top left corner of `g` on. */
  draw(g: CanvasRenderingContext2D, paper: Paper, ink: Ink, t: number): void {
    const now = moveIndexAt(this.trace, t);
    const made = `${paper.width} ${paper.height} ${ink.key}`;
    if (made !== this.made || now < this.drawn) {
      this.trail.width = paper.width;
      this.trail.height = paper.height;
      this.made = made;
      this.drawn = 0;
    }
    const trail = this.trail.getContext('2d')!;
    for (; this.drawn < now; this.drawn++) this.stroke(trail, this.drawn, null, paper, ink);

    g.drawImage(this.trail, 0, 0);
    const head = headAt(this.trace, t);
    if (now >= 0) this.stroke(g, now, head, paper, ink);
    // Over the lines: every tool change runs through a dock and would strike out its number.
    if (this.view.docks) this.drawDocks(g, paper, ink);
    const scale = this.scale(paper);
    g.beginPath();
    g.arc((head.x - this.view.minX) * scale, (this.view.maxY - head.y) * scale, 5 * paper.dot, 0, 2 * Math.PI);
    g.fillStyle = ink.head;
    g.strokeStyle = ink.ground;
    g.lineWidth = 2 * paper.dot;
    g.fill();
    g.stroke();
  }

  /** Every move of the trace at once, with nothing on top. */
  drawPath(g: CanvasRenderingContext2D, paper: Paper, ink: Ink): void {
    for (let i = 0; i < moveCount(this.trace); i++) this.stroke(g, i, null, paper, ink);
  }

  /** One scale for the whole layer and both sides: a view that zoomed would make fast moves look slower. */
  private scale(paper: Paper): number {
    return paper.width / (this.view.maxX - this.view.minX);
  }

  private stroke(g: CanvasRenderingContext2D, index: number, end: { x: number; y: number } | null, paper: Paper, ink: Ink): void {
    const s = segmentOf(this.trace, index);
    if (s.kind === TRACE_KIND.filament) return;
    const scale = this.scale(paper);
    g.beginPath();
    g.moveTo((s.x0 - this.view.minX) * scale, (this.view.maxY - s.y0) * scale);
    g.lineTo(((end ? end.x : s.x1) - this.view.minX) * scale, (this.view.maxY - (end ? end.y : s.y1)) * scale);
    g.strokeStyle = rampColour(ink, s.speed);
    g.lineCap = 'round';
    // Travel is drawn thinner: it leaves nothing on the part.
    g.lineWidth = (s.kind === TRACE_KIND.extrude ? 2 : 1) * paper.dot;
    g.stroke();
  }

  private drawDocks(g: CanvasRenderingContext2D, paper: Paper, { dock }: Ink): void {
    const scale = this.scale(paper);
    const { dot } = paper;
    g.strokeStyle = dock.line;
    g.lineWidth = dot;
    g.font = `${11 * dot}px ${dock.font}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    DOCK_X.forEach((at, i) => {
      const x = (at - this.view.minX) * scale;
      const y = (this.view.maxY - DOCK_Y) * scale;
      g.beginPath();
      g.roundRect(x - 11 * dot, y - 8 * dot, 22 * dot, 16 * dot, 3 * dot);
      g.fillStyle = dock.fill;
      g.fill();
      g.stroke();
      g.fillStyle = dock.text;
      g.fillText(String(i + 1), x, y);
    });
  }
}
