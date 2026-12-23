import {  } from '@u1-hush/core';
import type { HushReport } from '@u1-hush/core';
import type { PrintShape } from '../engine';
import { formatClock } from '../lib/format';
import { joltColumns } from '../lib/jolts';
import { levelKey } from '../lib/levels';
import { levelRuns } from '../lib/timeline';
import { drawPrint } from './PrintPicture';

export interface ShareCard {
  report: HushReport;
  shape: PrintShape | undefined;
  /** The answer as the page gives it. */
  lead: string;
  done: string;
  follow: string;
  /** Where the picture says it is from, or nothing for a copy of the site on this computer. */
  site: string | null;
}

const WIDTH = 1200;
const HEIGHT = 675;
const EDGE = 64;
const SANS = "'Host Grotesk', sans-serif";
const MONO = "'Geist Mono', monospace";

/** Words of `text` in lines no wider than `room`. */
function wrapped(context: CanvasRenderingContext2D, text: string, room: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = `${lines[lines.length - 1] ?? ''} ${word}`.trim();
    if (lines.length > 0 && context.measureText(longer).width <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** The result as a picture for a forum post or a chat, 1200 by 675. */
export async function shareCard({ report, shape, lead, done, follow, site }: ShareCard): Promise<Blob> {
  await Promise.all([document.fonts.load(`500 80px ${SANS}`), document.fonts.load(`400 20px ${MONO}`)]);
  const night = document.querySelector('.on-night') ?? document.documentElement;
  const token = (name: string): string => getComputedStyle(night).getPropertyValue(name).trim();

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  const sky = context.createLinearGradient(0, 0, 0, HEIGHT);
  for (const [at, colour] of [[0, '#080c26'], [0.62, '#16228f'], [1, '#2a3fd0']] as const) sky.addColorStop(at, colour);
  context.fillStyle = sky;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  // Stars at fixed places, so two pictures of one print are the same.
  context.fillStyle = '#ffffff';
  let seed = 7;
  const chance = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    context.globalAlpha = 0.12 + chance() * 0.5;
    context.beginPath();
    context.arc(chance() * WIDTH, chance() ** 1.5 * 430, chance() < 0.12 ? 1.8 : 1, 0, 7);
    context.fill();
  }
  context.globalAlpha = 1;

  context.fillStyle = '#ffeccb';
  context.save();
  context.translate(EDGE - 6, 34);
  context.scale(1.2, 1.2);
  context.fill(new Path2D('M20.6 5.2a11 11 0 1 0 6.2 16.9A9.2 9.2 0 0 1 20.6 5.2Z'));
  context.restore();
  context.fillStyle = '#ffffff';
  context.letterSpacing = '-0.8px';
  context.font = `600 30px ${SANS}`;
  context.fillText('Hush', EDGE + 38, 64);
  context.textAlign = 'right';
  context.fillStyle = '#dfe3ff';
  context.font = `400 22px ${SANS}`;
  context.letterSpacing = '0px';
  context.fillText('Night mode for the Snapmaker U1', WIDTH - EDGE, 62);
  context.textAlign = 'left';

  if (shape) {
    const picture = document.createElement('canvas');
    const size = drawPrint(picture, { shape, layers: report.layers, size: 330 }, 2, [18, 28, 110]);
    if (size) context.drawImage(picture, WIDTH - EDGE - 165 - size.width / 2, 270 - size.height / 2, size.width, size.height);
  }

  const room = shape ? 690 : WIDTH - 2 * EDGE;
  context.fillStyle = '#ffffff';
  let headline = 76;
  do context.font = `500 ${(headline -= 2)}px ${SANS}`;
  while (headline > 40 && Math.max(context.measureText(lead).width, context.measureText(done).width) * 0.955 > room);
  context.letterSpacing = `${-0.045 * headline}px`;
  context.fillText(lead, EDGE - 3, 190);
  context.fillText(done, EDGE - 3, 190 + headline * 1.04);
  context.letterSpacing = '-0.3px';
  context.font = `400 26px ${SANS}`;
  context.fillStyle = '#dfe3ff';
  wrapped(context, follow, room).slice(0, 4).forEach((line, i) => context.fillText(line, EDGE, 190 + headline * 1.04 + 48 + i * 35));

  // The wave of jolts along the bottom, as on the page.
  const { layers, startAt, utcOffsetMinutes: offset } = report;
  const from = layers[0]?.startTime ?? 0;
  const to = layers[layers.length - 1]?.endTime ?? 1;
  const scale = (WIDTH - 2 * EDGE) / (to - from);
  const columns = joltColumns(layers, 5 / scale);
  const top = Math.max(1, ...columns.map((column) => Math.max(column.before, column.after)));
  const baseline = 588;
  const high = 118;
  const x = (seconds: number): number => EDGE + (seconds - from) * scale;
  for (const run of levelRuns(layers)) {
    if (run.level === 'normal') continue;
    context.fillStyle = token(`--level-${levelKey(run.level)}`);
    context.globalAlpha = 0.22;
    context.fillRect(x(run.start), baseline - high, x(run.end) - x(run.start), high);
    context.globalAlpha = 1;
    context.fillRect(x(run.start), baseline, x(run.end) - x(run.start), 4);
  }
  for (const column of columns) {
    const wide = Math.max(1, x(column.end) - x(column.start) - 1.5);
    context.fillStyle = '#ffffff';
    context.globalAlpha = column.quiet ? 0.26 : 0.85;
    context.fillRect(x(column.start), baseline - (column.before / top) * high, wide, (column.before / top) * high);
    context.globalAlpha = 1;
    if (!column.quiet) continue;
    context.fillStyle = token(`--level-${levelKey(column.level)}`);
    context.fillRect(x(column.start), baseline - (column.after / top) * high, wide, (column.after / top) * high);
  }
  context.fillStyle = '#ffffff';
  context.font = `400 20px ${MONO}`;
  context.letterSpacing = '0px';
  context.fillText(formatClock(startAt + from * 1000, offset), EDGE, baseline + 30);
  context.textAlign = 'right';
  context.fillText(formatClock(report.after.finishAt, offset), WIDTH - EDGE, baseline + 30);
  context.textAlign = 'center';
  context.font = `400 19px ${SANS}`;
  context.fillStyle = '#dfe3ff';
  context.fillText('Jolts through the print: white as sliced, colour with Hush. Planned move by move, not measured.', WIDTH / 2, baseline + 30);
  if (site) context.fillText(site, WIDTH / 2, baseline + 60);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'));
}
