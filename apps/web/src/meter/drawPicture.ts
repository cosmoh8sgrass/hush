import { formatNumber } from '../lib/format';
import type { Block, Picture } from './picture';

/**
 * Draws a picture on a canvas, top to bottom, as tall as its text needs. Always the night
 * colours: a picture has one look wherever it is posted.
 */
const WIDTH = 1080;
const PAD = 72;
const INNER = WIDTH - 2 * PAD;
const SANS = "'Host Grotesk', system-ui, sans-serif";
const MONO = "'Geist Mono', ui-monospace, monospace";
const COLOUR = { top: '#1d2f9e', bottom: '#080c26', text: '#eef0ff', soft: '#b4bbe2', faint: '#97a0cd', line: '#46518c', bar: '#338ced', peak: '#4d5890', warn: '#f8e6c0', warnBg: '#3a2c0a' };

/** The page's fonts, which a canvas uses only once they are there. */
export async function loadPictureFonts(): Promise<void> {
  await Promise.all([`400 32px ${SANS}`, `600 32px ${SANS}`, `400 24px ${MONO}`].map((font) => document.fonts.load(font)));
}

class Pen {
  y = PAD;
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    /** False while the height is being worked out. */
    readonly ink: boolean,
  ) {}

  font(size: number, weight = 400, family = SANS): void {
    this.ctx.font = `${weight} ${size}px ${family}`;
  }

  put(text: string, x: number, y: number, colour: string, align: CanvasTextAlign = 'left'): void {
    if (!this.ink) return;
    this.ctx.fillStyle = colour;
    this.ctx.textAlign = align;
    this.ctx.fillText(text, x, y);
  }

  box(x: number, y: number, w: number, h: number, colour: string, radius = 0): void {
    if (!this.ink) return;
    this.ctx.fillStyle = colour;
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, radius);
    this.ctx.fill();
  }

  /** Wraps at spaces, and inside a word that is wider than the line (a result code). */
  lines(text: string, width: number): string[] {
    const out: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      const longer = line ? `${line} ${word}` : word;
      if (this.ctx.measureText(longer).width <= width) {
        line = longer;
        continue;
      }
      if (line) out.push(line);
      line = word;
      while (this.ctx.measureText(line).width > width) {
        let n = line.length - 1;
        while (n > 1 && this.ctx.measureText(line.slice(0, n)).width > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    if (line) out.push(line);
    return out;
  }

  paragraph(text: string, size: number, colour: string, options: { x?: number; width?: number; weight?: number; family?: string } = {}): void {
    const { x = PAD, width = INNER, weight = 400, family = SANS } = options;
    this.font(size, weight, family);
    for (const line of this.lines(text, width)) {
      this.y += size * 1.35;
      this.put(line, x, this.y - size * 0.3, colour);
    }
  }
}

function drawAxis(pen: Pen, block: Extract<Block, { kind: 'axis' }>): void {
  const { from, to, ticks } = block.axis;
  const x = (v: number): number => PAD + 20 + ((v - from) / (to - from)) * (INNER - 40);
  const top = pen.y + 20;
  const line = top + 46;
  for (const v of ticks) {
    pen.box(x(v) - (v === 0 ? 2 : 1), top, v === 0 ? 4 : 2, 92, v === 0 ? COLOUR.soft : COLOUR.line);
    pen.font(24);
    pen.put(v === 0 ? '0' : v > 0 ? `+${v}` : `\u2212${-v}`, x(v), top + 124, COLOUR.faint, 'center');
  }
  pen.box(x(block.ci95[0]), line - 9, Math.max(4, x(block.ci95[1]) - x(block.ci95[0])), 18, COLOUR.bar, 9);
  if (pen.ink) {
    pen.ctx.fillStyle = COLOUR.text;
    pen.ctx.beginPath();
    pen.ctx.arc(x(block.at), line, 15, 0, 2 * Math.PI);
    pen.ctx.fill();
  }
  pen.font(24);
  pen.put('quieter, dB', PAD, top + 162, COLOUR.faint);
  if (to > 0) pen.put('louder', WIDTH - PAD, top + 162, COLOUR.faint, 'right');
  pen.y = top + 172;
}

const CHART_HEIGHT = 260;

function drawMinutes(pen: Pen, block: Extract<Block, { kind: 'minutes' }>): void {
  const top = pen.y + 46;
  const bottom = top + CHART_HEIGHT;
  const highest = Math.max(10, ...block.peaks.filter((v) => v === v));
  const h = (v: number): number => (v === v ? (Math.max(0, v) / highest) * CHART_HEIGHT : 0);
  const step = highest > 40 ? 20 : 10;
  pen.font(22);
  for (let v = step; v <= highest; v += step) {
    pen.box(PAD, bottom - h(v), INNER, 1, COLOUR.line);
    pen.put(`${v} dB`, PAD, bottom - h(v) - 6, COLOUR.faint);
  }
  const slot = INNER / Math.max(1, block.values.length);
  // Neighbours overlap by a hair, or a night of 480 bars shows seams.
  block.peaks.forEach((v, i) => pen.box(PAD + i * slot, bottom - h(v), slot + 0.5, h(v), COLOUR.peak));
  block.values.forEach((v, i) => pen.box(PAD + i * slot, bottom - h(v), slot + 0.5, h(v), COLOUR.bar));
  pen.font(26, 600);
  for (const mark of block.marks) pen.put(mark.text, PAD + mark.at * slot, bottom - h(block.peaks[Math.floor(mark.at)] ?? 0) - 10, COLOUR.text, 'center');
  pen.box(PAD, bottom, INNER, 2, COLOUR.soft);
  pen.font(24);
  pen.put(block.from, PAD, bottom + 32, COLOUR.faint);
  pen.put(block.to, WIDTH - PAD, bottom + 32, COLOUR.faint, 'right');
  pen.y = bottom + 44;
}

const SPEED_ROW = 44;

function drawSpeeds(pen: Pen, block: Extract<Block, { kind: 'speeds' }>): void {
  const left = PAD + 150;
  // Room for the number and the words behind the longest bar.
  const width = INNER - 150 - 330;
  const most = Math.max(10, ...block.bars.map((bar) => bar.db));
  pen.y += 10;
  for (const bar of block.bars) {
    const length = Math.max(3, (bar.db / most) * width);
    pen.font(26);
    pen.put(`${bar.value} mm/s`, left - 18, pen.y + 28, COLOUR.soft, 'right');
    pen.box(left, pen.y + 6, length, SPEED_ROW - 14, bar.picked ? COLOUR.text : bar.loud ? COLOUR.warn : COLOUR.bar, 6);
    const note = [`${bar.db.toFixed(0)} dB`, bar.picked ? 'quiet pick' : '', bar.loud ? 'loud for its speed' : ''].filter(Boolean).join(', ');
    pen.put(note, left + length + 14, pen.y + 28, bar.loud ? COLOUR.warn : COLOUR.text);
    pen.y += SPEED_ROW;
  }
}

const PAIR_ROW = 48;

/** Two bars for every step, the first above the second, and the change behind them. */
function drawPairs(pen: Pen, block: Extract<Block, { kind: 'pairs' }>): void {
  const left = PAD + 210;
  const width = INNER - 210 - 170;
  const most = Math.max(10, ...block.bars.flatMap((bar) => [bar.before, bar.after]));
  pen.y += 10;
  for (const bar of block.bars) {
    pen.font(26);
    pen.put(`${formatNumber(bar.value)} ${block.unit}`, left - 18, pen.y + 28, COLOUR.soft, 'right');
    pen.box(left, pen.y + 4, Math.max(3, (bar.before / most) * width), 15, COLOUR.peak, 4);
    pen.box(left, pen.y + 21, Math.max(3, (bar.after / most) * width), 15, COLOUR.bar, 4);
    pen.font(26, bar.clear ? 600 : 400);
    pen.put(`${bar.db < 0 ? '\u2212' : '+'}${Math.abs(bar.db).toFixed(1)} dB`, WIDTH - PAD, pen.y + 28, bar.clear ? (bar.db < 0 ? COLOUR.text : COLOUR.warn) : COLOUR.faint, 'right');
    pen.y += PAIR_ROW;
  }
}

const LEVEL_ROW = 58;

/** Bars grow to the right with every decibel taken off; the line across the end is the interval. */
function drawLevels(pen: Pen, block: Extract<Block, { kind: 'levels' }>): void {
  const left = PAD + 150;
  const width = INNER - 150 - 400;
  const most = Math.max(3, ...block.bars.map(({ ci95 }) => 0 - ci95[0]));
  const at = (db: number): number => left + (Math.max(0, 0 - db) / most) * width;
  pen.y += 10;
  for (const bar of block.bars) {
    pen.font(28, bar.enough ? 600 : 400);
    pen.put(bar.name, left - 18, pen.y + 34, bar.enough ? COLOUR.text : COLOUR.soft, 'right');
    pen.box(left, pen.y + 8, Math.max(3, at(bar.db) - left), LEVEL_ROW - 20, COLOUR.bar, 6);
    const [far, near] = [at(bar.ci95[0]), at(bar.ci95[1])];
    pen.box(near, pen.y + 8 + (LEVEL_ROW - 20) / 2 - 2, Math.max(4, far - near), 4, COLOUR.text, 2);
    pen.font(26);
    pen.put(bar.text, left + width + 20, pen.y + 34, COLOUR.text);
    pen.y += LEVEL_ROW;
  }
}

const LABEL_WIDTH = 330;

function drawBlock(pen: Pen, block: Block): void {
  pen.y += 26;
  switch (block.kind) {
    case 'banner': {
      pen.font(38, 600);
      const lines = pen.lines(block.text, INNER - 60);
      const height = lines.length * 50 + 40;
      pen.box(PAD, pen.y, INNER, height, COLOUR.warnBg, 18);
      lines.forEach((line, i) => pen.put(line, PAD + 30, pen.y + 58 + 50 * i, COLOUR.warn));
      pen.y += height;
      return;
    }
    case 'figure':
      pen.paragraph(block.label, 34, COLOUR.soft);
      pen.paragraph(block.value, block.value.length > 9 ? 104 : 132, COLOUR.text, { weight: 600 });
      pen.paragraph(block.note, 36, COLOUR.soft);
      return;
    case 'axis':
      return drawAxis(pen, block);
    case 'minutes':
      return drawMinutes(pen, block);
    case 'speeds':
      return drawSpeeds(pen, block);
    case 'pairs':
      return drawPairs(pen, block);
    case 'levels':
      return drawLevels(pen, block);
    case 'text':
      return pen.paragraph(block.text, block.strong ? 34 : 28, block.strong ? COLOUR.text : COLOUR.soft, { weight: block.strong ? 600 : 400 });
    case 'facts':
      for (const row of block.rows) {
        const top = pen.y;
        pen.paragraph(row.label, 27, COLOUR.faint, { width: LABEL_WIDTH - 20 });
        const after = pen.y;
        pen.y = top;
        pen.paragraph(row.value, 27, COLOUR.text, { x: PAD + LABEL_WIDTH, width: INNER - LABEL_WIDTH });
        pen.y = Math.max(after, pen.y) + 8;
      }
      return;
    case 'list':
      pen.paragraph(block.title, 30, COLOUR.text, { weight: 600 });
      for (const item of block.items) {
        pen.y += 6;
        pen.paragraph(item, 26, COLOUR.soft);
      }
      return;
    case 'code':
      return pen.paragraph(block.text, 21, COLOUR.faint, { family: MONO });
  }
}

function drawAll(pen: Pen, picture: Picture): number {
  pen.font(30, 600);
  pen.put('Hush noise meter', PAD, pen.y + 10, COLOUR.text);
  pen.font(28);
  pen.put(picture.date, WIDTH - PAD, pen.y + 10, COLOUR.soft, 'right');
  pen.y += 34;
  pen.paragraph(picture.title, 46, COLOUR.text, { weight: 600 });
  for (const block of picture.blocks) drawBlock(pen, block);
  return Math.ceil(pen.y + PAD - 20);
}

export function drawPicture(canvas: HTMLCanvasElement, picture: Picture): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw pictures.');
  canvas.width = WIDTH;
  canvas.height = drawAll(new Pen(ctx, false), picture);
  const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, COLOUR.top);
  sky.addColorStop(0.35, COLOUR.bottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  drawAll(new Pen(ctx, true), picture);
}
