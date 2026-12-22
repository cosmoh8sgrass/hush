import type { GcodeIndex } from '@u1-hush/sim';

/** What a print looks like from outside, layer by layer: enough to draw it small. */
export interface PrintShape {
  /** Four numbers per line: from x, y to x, y, in mm. */
  lines: Float32Array;
  /** Toolhead of each line. */
  tools: Uint8Array;
  /** Where each layer's lines begin, with the end of the last layer after them. */
  starts: Uint32Array;
  /** Height of each layer's top, in mm. */
  tops: Float32Array;
  /** `#rrggbb` of the filament in each toolhead, as the slicer had it. */
  colours: string[];
}

/** What can be seen from outside. The prime tower, supports and brim are not part of the print. */
const SEEN = new Set(['Outer wall', 'Overhang wall', 'Top surface', 'Bridge']);
/** Shorter steps are joined: the picture has a few pixels per mm. */
const SHORTEST = 0.5;
/** Enough for a picture. A print with more leaves out layers evenly. */
const MOST_LINES = 160_000;

const LF = 10;
const G = 71;
const T = 84;
const X = 88;
const Y = 89;
const E = 69;
const SEMICOLON = 59;
const LABEL = ';TYPE:';

/** Walls and tops of a sliced plate, read from its lines without planning them. */
export function shapeOf(gcode: Uint8Array, index: GcodeIndex): PrintShape {
  const { layers, meta } = index;
  const first = read(gcode, index, 1);
  const every = Math.ceil(first.count / MOST_LINES);
  const { lines, tools, starts, count } = every > 1 ? read(gcode, index, every) : first;
  return {
    lines: lines.slice(0, count * 4),
    tools: tools.slice(0, count),
    starts,
    tops: Float32Array.from(layers, (layer) => layer.z),
    colours: (meta.config['filament_colour'] ?? '').split(';').map((colour) => (/^#[0-9a-f]{6}/i.test(colour.trim()) ? colour.trim().slice(0, 7) : '#9aa4c8')),
  };
}

function read(gcode: Uint8Array, { layers }: GcodeIndex, every: number): { lines: Float32Array; tools: Uint8Array; starts: Uint32Array; count: number } {
  let lines = new Float32Array(4 * 8192);
  let tools = new Uint8Array(8192);
  let count = 0;
  const starts = new Uint32Array(layers.length + 1);
  const decoder = new TextDecoder();
  let x = 0;
  let y = 0;
  let fromX = 0;
  let fromY = 0;
  let open = false;
  let tool = 0;
  let seen = false;

  const add = (): void => {
    if (count === tools.length) {
      const more = new Float32Array(lines.length * 2);
      more.set(lines);
      lines = more;
      const moreTools = new Uint8Array(tools.length * 2);
      moreTools.set(tools);
      tools = moreTools;
    }
    lines.set([fromX, fromY, x, y], count * 4);
    tools[count++] = tool;
    fromX = x;
    fromY = y;
  };
  /** Ends a wall where the head left it. */
  const close = (): void => {
    if (open && (fromX !== x || fromY !== y)) add();
    open = false;
  };

  for (const layer of layers) {
    starts[layer.index] = count;
    const drawn = layer.index % every === 0;
    seen = false;
    for (let at = layer.byteStart; at < layer.byteEnd; ) {
      let end = gcode.indexOf(LF, at);
      if (end < 0 || end > layer.byteEnd) end = layer.byteEnd;
      const c = gcode[at];
      const d = (gcode[at + 1] ?? 0) - 48;
      if (c === G && d >= 0 && d <= 3 && !((gcode[at + 2] ?? 0) >= 48 && (gcode[at + 2] ?? 0) <= 57)) {
        let toX = x;
        let toY = y;
        let lays = false;
        for (let i = at + 2; i < end; i++) {
          const letter = gcode[i];
          if (letter === SEMICOLON) break;
          if (letter !== X && letter !== Y && letter !== E) continue;
          let stop = i + 1;
          while (stop < end && (gcode[stop] as number) > 32 && gcode[stop] !== SEMICOLON) stop++;
          const value = Number(decoder.decode(gcode.subarray(i + 1, stop)));
          if (letter === X) toX = value;
          else if (letter === Y) toY = value;
          else lays = value > 0;
          i = stop - 1;
        }
        const wall = drawn && seen && lays && (toX !== x || toY !== y);
        if (!wall) close();
        else if (!open) {
          fromX = x;
          fromY = y;
          open = true;
        }
        x = toX;
        y = toY;
        if (wall && Math.hypot(x - fromX, y - fromY) >= SHORTEST) add();
      } else if (c === T && d >= 0 && d <= 9) {
        close();
        tool = d;
      } else if (c === SEMICOLON && gcode[at + 1] === T && end - at < 40) {
        const text = decoder.decode(gcode.subarray(at, end)).trim();
        if (text.startsWith(LABEL)) {
          close();
          seen = SEEN.has(text.slice(LABEL.length));
        }
      }
      at = end + 1;
    }
    close();
  }
  starts[layers.length] = count;
  return { lines, tools, starts, count };
}
