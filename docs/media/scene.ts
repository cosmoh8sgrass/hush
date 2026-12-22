/**
 * Paints the site's landscape into the cards. A card asks for one with
 *
 *   <div class="scene scene--night" data-sky="night" data-hills="10" data-lie="0.7 1.03 0.2 0.4" data-night="0.4 0.6"></div>
 *
 * `data-lie` is horizon, front, height at the horizon, height at the front. `data-night` says
 * between which shares of the width the hills go over from as sliced to Night.
 */
import { drawHills, drawStars, PALETTES, placeHill, type Lie, type PaletteName } from '../../apps/web/src/scene/draw';
import data from '../../apps/web/src/scene/ridges.json';
import { outline } from '../../apps/web/src/scene/ridges';

const sliced = data.halfSpeeds.normal.map(outline);
const night = data.halfSpeeds.night.map(outline);
const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** How far hill `depth` (0 at the back, 1 in front) has gone over to Night at a place in the picture. */
type Change = (across: number, depth: number) => number;

function canvasIn(scene: HTMLElement, name: string): CanvasRenderingContext2D {
  let canvas = scene.querySelector<HTMLCanvasElement>(`canvas.${name}`);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = `scene__layer ${name}`;
    scene.append(canvas);
  }
  canvas.width = scene.clientWidth * devicePixelRatio;
  canvas.height = scene.clientHeight * devicePixelRatio;
  const g = canvas.getContext('2d')!;
  g.scale(devicePixelRatio, devicePixelRatio);
  return g;
}

function paint(scene: HTMLElement, change: Change): void {
  const [width, height] = [scene.clientWidth, scene.clientHeight];
  if (!width) return;
  const [horizon, front, far, near] = scene.dataset.lie!.split(' ').map(Number) as [number, number, number, number];
  const lie: Lie = { horizon, front, tall: [far, near] };
  const count = Number(scene.dataset.hills);
  if (!scene.firstElementChild) {
    if (scene.dataset.sky !== 'dawn') drawStars(canvasIn(scene, 'stars'), width, height * 0.6, Math.round((width * height) / 5000));
    scene.insertAdjacentHTML('beforeend', '<span class="scene__orb"></span>');
  }
  const hills = Array.from({ length: count }, (_, i) => {
    const layer = Math.round((i * (sliced.length - 1)) / (count - 1));
    const { from, share } = placeHill(i, count, width, height, lie);
    return sliced[layer]!.map((speed, k, all) => speed + (night[layer]![k]! - speed) * change((k / (all.length - 1) - from) / share, i / (count - 1)));
  });
  drawHills(canvasIn(scene, 'hills'), width, height, hills, PALETTES[scene.dataset.sky as PaletteName], lie);
}

const scenes = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.scene')];
// Only the card named in the address has a size, and only once the page has loaded.
addEventListener('load', () => {
  for (const scene of scenes()) {
    const [from, to] = scene.dataset.night!.split(' ').map(Number) as [number, number];
    paint(scene, (across) => smooth((across - from) / Math.max(1e-6, to - from)));
  }
});

const MORPH_SECONDS = 1.5;
const STAGGER_SECONDS = 0.7;
/** The whole landscape, `seconds` into its change from as sliced to Night. */
(window as unknown as { morph: (seconds: number) => void }).morph = (seconds) => {
  for (const scene of scenes()) paint(scene, (_, depth) => smooth((seconds - depth * STAGGER_SECONDS) / MORPH_SECONDS));
};
