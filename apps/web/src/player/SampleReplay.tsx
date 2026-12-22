import { useEffect, useState } from 'react';
import { decodeClip, type TracePair } from './clip';
import { MotionPlayer } from './MotionPlayer';

/** Predicted for the whole sample print, heating included. `motion.test.ts` holds both to the engine. */
export const WHOLE_PRINT = '1 h 16 min';
export const WHOLE_PRINT_ADDS_MINUTES = 11;

/** The start page's replay: a few seconds of this project's own four-colour print. */
export function SampleReplay() {
  const [pair, setPair] = useState<TracePair | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('./samples/clip.bin', { signal: controller.signal })
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
      .then((buffer) => setPair(decodeClip(buffer)))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  return (
    <figure className="sample-replay on-night">
      {pair ? <MotionPlayer pair={pair} afterLabel="Night" afterKey="night" loop /> : <div className="sample-replay__wait" role="status">{failed ? 'The replay could not be loaded.' : ''}</div>}
      <figcaption>
        Sixteen seconds of a four-colour print, with one tool change, in real time. Both sides make exactly the same
        moves. Over the whole print, Night adds {WHOLE_PRINT_ADDS_MINUTES} minutes to {WHOLE_PRINT}.
      </figcaption>
    </figure>
  );
}
