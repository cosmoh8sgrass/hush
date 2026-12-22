/**
 * Was the phone moved? From 1 m to 1.3 m a small source gets about 2 dB softer, and nothing in the
 * sound tells that from a quiet mode. The motion sensor does.
 *
 * It feels gravity all the time, so a phone that lies differently afterwards has been moved, and
 * so has one that was in a hand for a while. One tap on the screen is neither: it is over within a
 * tenth of a second, and the phone lies as before. The owner has to tap, so that must not count.
 *
 * Browsers round the sensor to 0.1 m/s² (W3C, Device Orientation and Motion), which alone reads as
 * up to 0.09 of shaking and turns gravity by half a degree. The limits below are well clear of both.
 * They come from how large these motions are, and have not been tried on real phones.
 */

export interface PhoneMove {
  atSeconds: number;
  seconds: number;
}

const WINDOW_SECONDS = 0.5;
/** Shaking of the measured acceleration within a window, m/s². A phone in a hand is well above, one on a shelf far below. */
const HANDLED = 0.5;
const CALM = 0.2;
/** Windows in a row that must shake: a tap fills one, and two when it falls between them. */
const HANDLED_WINDOWS = 3;
/** Degrees by which gravity must have turned between two calm moments. */
const TURNED_DEGREES = 4;

type Vector = readonly [number, number, number];

const degreesBetween = (a: Vector, b: Vector): number => {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const length = Math.hypot(...a) * Math.hypot(...b);
  return length > 0 ? (Math.acos(Math.max(-1, Math.min(1, dot / length))) * 180) / Math.PI : 0;
};

export class StillnessWatch {
  readonly moves: PhoneMove[] = [];
  /** Shaking in the last whole window, m/s². NaN before the first. */
  shake = NaN;
  private readonly sum = [0, 0, 0];
  private squares = 0;
  private count = 0;
  private windowStart = NaN;
  private rough = 0;
  private roughSince = NaN;
  private moving = false;
  /** How the phone lay when it last lay still. */
  private rest: { gravity: Vector; until: number } | null = null;

  /** Acceleration with gravity, m/s², at a time in seconds that never goes back. */
  push(x: number, y: number, z: number, seconds: number): void {
    if (![x, y, z, seconds].every(Number.isFinite)) return;
    if (this.windowStart !== this.windowStart) this.windowStart = seconds;
    if (seconds - this.windowStart >= WINDOW_SECONDS) {
      this.close(seconds);
      this.windowStart = seconds;
    }
    this.sum[0]! += x;
    this.sum[1]! += y;
    this.sum[2]! += z;
    this.squares += x * x + y * y + z * z;
    this.count++;
  }

  private close(now: number): void {
    const n = this.count;
    const mean: Vector = [this.sum[0]! / n, this.sum[1]! / n, this.sum[2]! / n];
    const shake = Math.sqrt(Math.max(0, this.squares / n - mean[0] ** 2 - mean[1] ** 2 - mean[2] ** 2));
    this.sum.fill(0);
    this.squares = 0;
    this.count = 0;
    this.shake = shake;

    if (shake >= HANDLED) {
      if (this.rough++ === 0) this.roughSince = this.windowStart;
      if (this.rough >= HANDLED_WINDOWS && !this.moving) this.begin(this.roughSince);
    } else {
      this.rough = 0;
    }
    if (shake <= CALM) {
      if (this.moving) this.end(this.windowStart);
      else if (this.rest && degreesBetween(this.rest.gravity, mean) >= TURNED_DEGREES) {
        this.begin(this.rest.until);
        this.end(this.windowStart);
      }
      // Kept from the last time it was put down: followed at every window, a slow slide would never count.
      this.rest = { gravity: this.rest?.gravity ?? mean, until: now };
    }
  }

  private begin(at: number): void {
    this.moving = true;
    this.moves.push({ atSeconds: at, seconds: 0 });
  }

  private end(at: number): void {
    const move = this.moves[this.moves.length - 1]!;
    move.seconds = Math.max(WINDOW_SECONDS, at - move.atSeconds);
    this.moving = false;
    this.rest = null;
  }
}
