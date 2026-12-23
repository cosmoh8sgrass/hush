import { useEffect, useState } from 'react';
import { useTexts } from '../i18n/language';
import { decodeClip, type TracePair } from './clip';
import { MotionPlayer } from './MotionPlayer';

/** Predicted for the whole sample print, heating included. `motion.test.ts` holds both to the engine. */
export const WHOLE_PRINT_MINUTES = 76;
export const WHOLE_PRINT_ADDS_MINUTES = 11;

/** The start page's replay: a few seconds of this project's own four-colour print. */
export function SampleReplay() {
  const { replay: t, duration } = useTexts();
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
      {pair ? <MotionPlayer pair={pair} words={t.player} afterLabel="Night" afterKey="night" loop /> : <div className="sample-replay__wait" role="status">{failed ? t.failed : ''}</div>}
      <figcaption>{t.caption(duration(WHOLE_PRINT_ADDS_MINUTES * 60), duration(WHOLE_PRINT_MINUTES * 60))}</figcaption>
    </figure>
  );
}
