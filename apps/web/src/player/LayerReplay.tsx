import { useEffect, useMemo, useState } from 'react';
import { Notice } from '../components/Notice';
import { isCancelled, traceRun, type HushRun, type PlateOutcome } from '../engine';
import type { TracePair } from './clip';
import { MotionPlayer } from './MotionPlayer';

interface LayerReplayProps {
  source: Blob;
  sourceName: string;
  run: HushRun;
  outcome: PlateOutcome;
  level: string;
  swatch: string;
}

/** Any quiet layer of the owner's own print, as sliced and as rewritten. */
export function LayerReplay({ source, sourceName, run, outcome, level, swatch }: LayerReplayProps) {
  const { layers } = outcome.report;
  const quiet = useMemo(() => layers.filter((l) => l.level !== 'normal').map((l) => l.index), [layers]);
  const [layer, setLayer] = useState(quiet[quiet.length >> 1] ?? 0);
  const [state, setState] = useState<{ layer: number; pair: TracePair } | { layer: number; failed: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // A dragged slider passes many layers; only the one it rests on is planned.
    const timer = setTimeout(() => {
      traceRun(source, sourceName, run, outcome.name, layer, controller.signal).then(
        (pair) => setState({ layer, pair }),
        (error: unknown) => {
          if (!isCancelled(error)) setState({ layer, failed: error instanceof Error ? error.message : String(error) });
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, sourceName, run, outcome.name, layer]);

  const position = Math.max(0, quiet.indexOf(layer));
  return (
    <section className="panel" aria-labelledby="replay-title">
      <h3 id="replay-title">See and hear a layer</h3>
      <label className="replay__layer">
        <span>
          Layer <span className="mono">{layer + 1}</span> of {layers.length}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0, quiet.length - 1)}
          value={position}
          aria-valuetext={`Layer ${layer + 1}`}
          onChange={(event) => setLayer(quiet[Number(event.currentTarget.value)] ?? layer)}
        />
      </label>
      {state && 'pair' in state ? (
        <MotionPlayer pair={state.pair} afterLabel={level} afterKey={swatch} />
      ) : state ? (
        <Notice tone="error">This layer could not be replayed: {state.failed}</Notice>
      ) : (
        <p role="status" className="muted">
          Planning the layer.
        </p>
      )}
    </section>
  );
}
