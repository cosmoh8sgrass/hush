import { useEffect, useMemo, useState } from 'react';
import { Notice } from '../components/Notice';
import { isCancelled, type Desk, type PlateOutcome } from '../engine';
import type { TracePair } from './clip';
import { MotionPlayer } from './MotionPlayer';

interface LayerReplayProps {
  trace: Desk['trace'];
  outcome: PlateOutcome;
  level: string;
  swatch: string;
}

/** Any quiet layer of the owner's own print, as sliced and as rewritten. */
export function LayerReplay({ trace, outcome, level, swatch }: LayerReplayProps) {
  const { layers } = outcome.report;
  const quiet = useMemo(() => layers.filter((l) => l.level !== 'normal').map((l) => l.index), [layers]);
  const [picked, setLayer] = useState(quiet[quiet.length >> 1] ?? 0);
  // Other hours can leave the picked layer as sliced.
  const layer = quiet.includes(picked) ? picked : (quiet[quiet.length >> 1] ?? 0);
  const [state, setState] = useState<{ layer: number; pair: TracePair } | { layer: number; failed: string } | null>(null);

  useEffect(() => {
    let live = true;
    // A dragged slider passes many layers; only the one it rests on is planned.
    const timer = setTimeout(() => {
      trace(outcome, layer).then(
        (pair) => live && setState({ layer, pair }),
        (error: unknown) => {
          if (live && !isCancelled(error)) setState({ layer, failed: error instanceof Error ? error.message : String(error) });
        },
      );
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [trace, outcome, layer]);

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
