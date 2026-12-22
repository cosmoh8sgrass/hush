import { useEffect, useMemo, useRef } from 'react';
import { drawHills, drawStars, PALETTES, placeHill, speedAt, type Lie, type PaletteName } from './draw';
import data from './ridges.json';
import { outline, type RidgeLevel } from './ridges';
import '../styles/scene.css';

const WIDE: Lie = { horizon: 0.735, front: 1.03, tall: [0.14, 0.29] };
const SETTLE_SECONDS = 1.5;
/** The nearer hills follow the farther ones, seconds from first to last. */
const STAGGER_SECONDS = 0.7;
/** Which hill the light walks on, from the back, and how long it takes to cross the picture. */
const LIGHT_HILL = 0.34;
const LIGHT_SECONDS = 70;

interface LandscapeProps {
  level: RidgeLevel;
  sky: PaletteName;
  /** How many of the stored layers to draw. */
  hills?: number;
  lie?: Lie;
  /** Shows a small light that follows one layer and says its planned speed. */
  light?: boolean;
  className?: string;
}

const outlines = new Map<RidgeLevel, Float32Array[]>();
function outlinesOf(level: RidgeLevel): Float32Array[] {
  let known = outlines.get(level);
  if (!known) outlines.set(level, (known = data.halfSpeeds[level].map(outline)));
  return known;
}

const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Hills whose heights are the planned toolhead speeds of a real print, one hill per layer. A change
 * of `level` moves every point from the old planned speed to the new one.
 */
export function Landscape({ level, sky, hills = 10, lie = WIDE, light = false, className = '' }: LandscapeProps) {
  const ridges = useRef<HTMLCanvasElement | null>(null);
  const stars = useRef<HTMLCanvasElement | null>(null);
  const lamp = useRef<HTMLSpanElement | null>(null);
  /** Evenly spread over the stored layers. */
  const chosen = useMemo(() => Array.from({ length: hills }, (_, i) => Math.round((i * (data.layers.length - 1)) / Math.max(1, hills - 1))), [hills]);
  const target = useMemo(() => chosen.map((i) => outlinesOf(level)[i]!), [chosen, level]);
  const shown = useRef<Float32Array[] | null>(null);
  const size = useRef({ width: 0, height: 0 });

  const paint = useRef(() => {});
  paint.current = () => {
    const canvas = ridges.current;
    if (!canvas || !shown.current) return;
    const { width, height } = size.current;
    const g = canvas.getContext('2d')!;
    const scale = canvas.width / Math.max(1, width);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, height);
    drawHills(g, width, height, shown.current, PALETTES[sky], lie);
  };

  useEffect(() => {
    const canvas = ridges.current!;
    const fit = new ResizeObserver(() => {
      const [width, height] = [canvas.clientWidth, canvas.clientHeight];
      const scale = Math.min(2, devicePixelRatio || 1);
      size.current = { width, height };
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      paint.current();
      const night = stars.current;
      if (!night) return;
      night.width = canvas.width;
      night.height = canvas.height;
      const g = night.getContext('2d')!;
      g.scale(scale, scale);
      drawStars(g, width, height * 0.6, Math.round((width * height) / 7000));
    });
    fit.observe(canvas);
    return () => fit.disconnect();
  }, []);

  useEffect(() => {
    const from = shown.current;
    if (!from || calm()) {
      shown.current = target;
      paint.current();
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function tick() {
      const t = (performance.now() - began) / 1000;
      shown.current = target.map((to, i) => {
        const wait = (STAGGER_SECONDS * i) / Math.max(1, target.length - 1);
        const share = ease(Math.min(1, Math.max(0, (t - wait) / SETTLE_SECONDS)));
        return to.map((v, k) => from[i]![k]! + (v - from[i]![k]!) * share);
      });
      paint.current();
      if (t < SETTLE_SECONDS + STAGGER_SECONDS) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);

  useEffect(() => {
    const element = lamp.current;
    if (!light || !element) return;
    const hill = Math.round(LIGHT_HILL * (chosen.length - 1));
    const label = element.lastElementChild!;
    const began = performance.now() - LIGHT_SECONDS * 580;
    const place = (now: number): void => {
      const { width, height } = size.current;
      const across = ((now - began) / 1000 / LIGHT_SECONDS) % 1;
      const { foot, unit, from, share } = placeHill(hill, chosen.length, width, height, lie);
      const speed = speedAt(shown.current![hill]!, from + across * share);
      const y = foot - speed * unit;
      element.style.transform = `translate(${across * width}px, ${y}px)`;
      // Out of sight while it walks behind a nearer hill.
      const behind = shown.current!.some((speeds, i) => {
        if (i <= hill) return false;
        const near = placeHill(i, chosen.length, width, height, lie);
        return near.foot - speedAt(speeds, near.from + across * near.share) * near.unit < y - 2;
      });
      element.style.opacity = behind ? '0' : '1';
      const text = `${Math.round(speed)} mm/s`;
      if (label.textContent !== text) label.textContent = text;
    };
    if (calm()) {
      const still = new ResizeObserver(() => place(performance.now()));
      still.observe(ridges.current!);
      return () => still.disconnect();
    }
    let frame = 0;
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (!entry?.isIntersecting) return;
      frame = requestAnimationFrame(function tick(now) {
        place(now);
        frame = requestAnimationFrame(tick);
      });
    });
    seen.observe(ridges.current!);
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [light, chosen, lie]);

  return (
    <div className={`scene scene--${sky} ${className}`} aria-hidden="true">
      {sky === 'dawn' ? null : <canvas ref={stars} className="scene__layer" />}
      <span className="scene__orb" />
      <canvas ref={ridges} className="scene__layer" />
      {light ? (
        <span ref={lamp} className="scene__light">
          <span className="scene__speed" />
        </span>
      ) : null}
    </div>
  );
}
