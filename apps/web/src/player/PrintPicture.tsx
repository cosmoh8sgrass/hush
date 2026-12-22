import type { LayerPlan } from '@u1-hush/core';
import { useEffect, useRef } from 'react';
import type { PrintShape } from '../engine';
import { useTheme } from '../lib/hooks';

interface PrintPictureProps {
  shape: PrintShape;
  /** Layers that print as sliced are drawn pale. Without a plan every layer has its colour. */
  layers?: readonly LayerPlan[];
  /** The layer to point out, 0-based. */
  layer?: number;
  /** The longer side in CSS pixels. The other is as long as the print needs. */
  size: number;
}

/** Seen from the front left corner, from above: the print stands as it does behind the U1's door. */
const TURN = (-35 * Math.PI) / 180;
const TILT = (28 * Math.PI) / 180;
const SHADES = 6;

type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mix = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map((i) => (a[i] as number) + ((b[i] as number) - (a[i] as number)) * share) as Rgb;
const css = (colour: Rgb): string => `rgb(${colour.map(Math.round).join(' ')})`;

/** A filament's colour that can be told from the page behind it: black on a dark page and white on a light one move a little. */
export function visible(colour: Rgb, ground: Rgb): Rgb {
  const light = ([r, g, b]: Rgb): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const gap = Math.abs(light(colour) - light(ground));
  return gap >= 0.25 ? colour : mix(colour, light(ground) < 0.5 ? [255, 255, 255] : [40, 48, 80], 0.25 - gap / 2);
}

const up = Math.cos(TILT);
const across = (x: number, y: number): number => x * Math.cos(TURN) - y * Math.sin(TURN);
const deep = (x: number, y: number): number => (x * Math.sin(TURN) + y * Math.cos(TURN)) * Math.sin(TILT);

/** How a print fits a picture whose longer side is `size`. Null for a print without walls. */
function frameOf({ lines, starts, tops }: PrintShape, size: number): { width: number; height: number; zoom: number; offX: number; offY: number } | null {
  let [left, right, top, bottom] = [Infinity, -Infinity, -Infinity, Infinity];
  for (let i = 0; i < tops.length; i++) {
    const z = (tops[i] as number) * up;
    for (let j = starts[i] as number; j < (starts[i + 1] as number); j++) {
      const x = lines[j * 4 + 2] as number;
      const y = lines[j * 4 + 3] as number;
      const u = across(x, y);
      const v = deep(x, y) + z;
      if (u < left) left = u;
      if (u > right) right = u;
      if (v > top) top = v;
      if (v < bottom) bottom = v;
    }
  }
  if (!(right > left)) return null;
  const edge = 0.02 * size;
  const zoom = (size - 2 * edge) / Math.max(right - left, top - bottom);
  return { width: (right - left) * zoom + 2 * edge, height: (top - bottom) * zoom + 2 * edge, zoom, offX: edge - left * zoom, offY: edge + top * zoom };
}

/** Draws from the bottom layer up, so that what is in front covers what is behind it. Returns the size of the picture in CSS pixels. */
export function drawPrint(canvas: HTMLCanvasElement, { shape, layers, layer, size }: PrintPictureProps, scale: number, ground: Rgb): { width: number; height: number } | null {
  const frame = frameOf(shape, size);
  const context = canvas.getContext('2d');
  if (!frame || !context) return null;
  canvas.width = Math.round(frame.width * scale);
  canvas.height = Math.round(frame.height * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  const { lines, tools, starts, tops, colours } = shape;
  const { zoom, offX, offY } = frame;

  const stroke = (i: number, styleOf: (tool: number, shade: number) => string, width: number): void => {
    const groups = new Map<number, Path2D>();
    const z = (tops[i] as number) * up;
    for (let j = starts[i] as number; j < (starts[i + 1] as number); j++) {
      const [x0, y0, x1, y1] = [lines[j * 4], lines[j * 4 + 1], lines[j * 4 + 2], lines[j * 4 + 3]] as [number, number, number, number];
      const du = across(x1 - x0, y1 - y0);
      const length = Math.hypot(x1 - x0, y1 - y0);
      const shade = Math.min(SHADES - 1, Math.floor((Math.abs(du) / length) * SHADES));
      const key = (tools[j] as number) * SHADES + shade;
      let path = groups.get(key);
      if (!path) groups.set(key, (path = new Path2D()));
      path.moveTo(across(x0, y0) * zoom + offX, offY - (deep(x0, y0) + z) * zoom);
      path.lineTo(across(x1, y1) * zoom + offX, offY - (deep(x1, y1) + z) * zoom);
    }
    context.lineWidth = width;
    for (const [key, path] of groups) {
      context.strokeStyle = styleOf(Math.floor(key / SHADES), key % SHADES);
      context.stroke(path);
    }
  };

  context.lineCap = 'round';
  const palette = colours.map((colour) => visible(rgb(colour), ground));
  const styles = [false, true].map((pale) =>
    palette.map((colour) => Array.from({ length: SHADES }, (_, shade) => css(mix(mix(colour, [0, 0, 0], 0.34 * (1 - shade / (SHADES - 1))), ground, pale ? 0.72 : 0)))),
  );
  const other = css(visible([154, 164, 200], ground));
  for (let i = 0; i < tops.length; i++) {
    const height = (tops[i] as number) - (tops[i - 1] ?? 0);
    const loud = layers !== undefined && layers[i]?.level === 'normal';
    stroke(i, (tool, shade) => styles[loud ? 1 : 0]?.[tool]?.[shade] ?? other, Math.max(0.9, height * up * zoom * 1.25));
  }
  if (layer !== undefined && layer < tops.length) {
    const mark = ground[0] < 128 ? 'rgb(255 255 255)' : 'rgb(8 12 38)';
    context.globalAlpha = 0.9;
    stroke(layer, () => mark, 1.25);
  }
  return frame;
}

/** The owner's own print, drawn from its file in the colours of its filament. */
export function PrintPicture({ shape, layers, layer, size }: PrintPictureProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [theme] = useTheme();
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const drawn = drawPrint(element, { shape, layers, layer, size }, Math.min(3, window.devicePixelRatio || 1), groundOf(element));
    element.style.width = `${drawn?.width ?? 0}px`;
    element.style.height = `${drawn?.height ?? 0}px`;
  }, [shape, layers, layer, size, theme]);
  return <canvas ref={canvas} className="print-picture" aria-hidden="true" />;
}

/** The colour behind an element, from the nearest parent that has one. */
function groundOf(element: Element): Rgb {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const [r, g, b, a = 1] = (getComputedStyle(at).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    if (r !== undefined && g !== undefined && b !== undefined && a > 0.9) return [r, g, b];
  }
  return [8, 12, 38];
}
