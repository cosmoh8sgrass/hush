/**
 * The phone's motion sensor, watched while the meter listens. Nothing of it is stored but when the
 * phone was moved. Android browsers give it to any page; on an iPhone the owner has to allow it, in
 * a tap; a computer has none, and the meter does without. Chrome has the function that asks as well,
 * without needing it, so only a sensor that stays silent is asked for.
 */
import { StillnessWatch, type PhoneMove, type Recording } from '@u1-hush/acoustics';

/** `at` in epoch milliseconds. */
export interface MoveSeen {
  at: number;
  seconds: number;
}

type AskingEvent = typeof DeviceMotionEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };

const motionEvent = (): AskingEvent | undefined => (globalThis as { DeviceMotionEvent?: AskingEvent }).DeviceMotionEvent;

export class Motion {
  private watch = new StillnessWatch();
  private listening = false;
  private asked = false;
  /** Epoch milliseconds at which the sensor's clock, which never jumps, stood at zero. */
  private zero = Date.now() - performance.now();

  constructor(private readonly onChange: () => void) {}

  /** The sensor is silent, and the owner's permission may be why. Worth reading once it had time to speak. */
  get asks(): boolean {
    return !this.asked && !this.works && typeof motionEvent()?.requestPermission === 'function';
  }

  /** The sensor speaks. A computer may have the event and never a value in it. */
  get works(): boolean {
    return this.shake !== null;
  }

  /** How much the phone shakes now, m/s²; null when it cannot tell. */
  get shake(): number | null {
    return this.watch.shake === this.watch.shake ? this.watch.shake : null;
  }

  moves(): MoveSeen[] {
    return this.watch.moves.map((m) => ({ at: this.zero + 1000 * m.atSeconds, seconds: m.seconds }));
  }

  /** Must be called inside a tap. */
  async ask(): Promise<void> {
    await motionEvent()?.requestPermission?.().catch(() => undefined);
    this.asked = true;
    this.onChange();
  }

  start(): void {
    if (this.listening || !motionEvent()) return;
    this.listening = true;
    window.addEventListener('devicemotion', this.heard);
  }

  /** Forgets what was before: the phone may be put in place until the meter starts. */
  reset(): void {
    this.watch = new StillnessWatch();
    this.zero = Date.now() - performance.now();
  }

  stop(): void {
    this.listening = false;
    window.removeEventListener('devicemotion', this.heard);
  }

  private readonly heard = (event: DeviceMotionEvent): void => {
    const a = event.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null) return;
    const { length } = this.watch.moves;
    const silent = !this.works;
    this.watch.push(a.x, a.y, a.z, performance.now() / 1000);
    if (this.watch.moves.length !== length || silent === this.works) this.onChange();
  };
}

/** The moves as the recording holds them: in seconds of its own clock. */
export function withMoves(recording: Recording, moves: readonly MoveSeen[] | null): Recording {
  if (moves === null) return recording;
  const start = Date.parse(recording.startedAt);
  const own = moves.map((m): PhoneMove => ({ atSeconds: (m.at - start) / 1000, seconds: m.seconds }));
  return { ...recording, moves: own.filter((m) => m.atSeconds + m.seconds > 0) };
}
