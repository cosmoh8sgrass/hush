import { JOLT_NOTE, joltsOf } from '@u1-hush/core';
import { useEffect, useMemo, useState } from 'react';
import { Notice } from '../components/Notice';
import { isCancelled, type Desk, type LayerTrace, type PlateOutcome, type PrintShape } from '../engine';
import { formatClock, formatNumber } from '../lib/format';
import { ChangedLines } from './ChangedLines';
import { JoltStrip } from './JoltStrip';
import { MotionPlayer } from './MotionPlayer';
import { PrintPicture } from './PrintPicture';

interface LayerReplayProps {
  trace: Desk['trace'];
  outcome: PlateOutcome;
  shape: PrintShape | undefined;
  level: string;
  swatch: string;
  /** The print's name, for a video of a layer. */
  name: string;
}

/** The quiet part of the owner's own print: how often it jolts, and any layer of it as sliced and as rewritten. */
export function LayerReplay({ trace, outcome, shape, level, swatch, name }: LayerReplayProps) {
  const { report } = outcome;
  const { layers } = report;
  const quiet = useMemo(() => layers.filter((l) => l.level !== 'normal').map((l) => l.index), [layers]);
  const [picked, setLayer] = useState(quiet[quiet.length >> 1] ?? 0);
  // Other hours can leave the picked layer as sliced.
  const layer = quiet.includes(picked) ? picked : (quiet[quiet.length >> 1] ?? 0);
  const [state, setState] = useState<{ layer: number; trace: LayerTrace } | { layer: number; failed: string } | null>(null);

  useEffect(() => {
    let live = true;
    trace(outcome, layer).then(
      (found) => live && setState({ layer, trace: found }),
      (error: unknown) => {
        if (live && !isCancelled(error)) setState({ layer, failed: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [trace, outcome, layer]);

  const [lines, setLines] = useState(false);
  const position = Math.max(0, quiet.indexOf(layer));
  const plan = layers[layer];
  const clock = plan ? formatClock(report.startAt + plan.startTime * 1000, report.utcOffsetMinutes) : '';
  const jolts = joltsOf(report);
  return (
    <section className="panel" aria-labelledby="replay-title">
      <div className="hear">
        <div className="hear__words">
          <h3 id="replay-title">What you will hear</h3>
          <dl className="jolt-counts">
            <div>
              <dt>
                <span className="legend__swatch level-fill--normal" aria-hidden="true" /> As sliced
              </dt>
              <dd>
                {formatNumber(jolts.before)} <span>{jolts.before === 1 ? 'jolt' : 'jolts'}</span>
              </dd>
            </div>
            <div>
              <dt>
                <span className={`legend__swatch level-fill--${swatch}`} aria-hidden="true" /> With Hush
              </dt>
              <dd>
                {formatNumber(jolts.after)} <span>{jolts.after === 1 ? 'jolt' : 'jolts'}</span>
              </dd>
            </div>
          </dl>
          <p className="muted small">
            In the {quiet.length === layers.length ? 'layers of this print' : 'quiet layers'}. {JOLT_NOTE} Press a layer to see and hear it.
          </p>
        </div>
        {shape ? (
          <figure className="hear__print">
            <PrintPicture shape={shape} layers={layers} layer={layer} size={220} />
            <figcaption>{quiet.length === layers.length ? 'All of it prints quietly' : 'In full colour: the quiet part'}</figcaption>
          </figure>
        ) : null}
      </div>
      <JoltStrip report={report} layer={layer} onPick={setLayer} />
      <label className="replay__layer">
        <span>
          Layer <span className="mono">{layer + 1}</span> of {layers.length}, {clock}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0, quiet.length - 1)}
          value={position}
          aria-valuetext={`Layer ${layer + 1}, ${clock}: ${formatNumber(plan?.sliced.hardStarts ?? 0)} jolts as sliced, ${formatNumber(plan?.hardStarts ?? 0)} with Hush`}
          onChange={(event) => setLayer(quiet[Number(event.currentTarget.value)] ?? layer)}
        />
      </label>
      {state && 'trace' in state ? (
        <>
          <MotionPlayer
            pair={state.trace.pair}
            afterLabel={level}
            afterKey={swatch}
            video={{ title: name, layer: `layer ${state.layer + 1} of ${layers.length}`, fileName: `${name}_layer-${state.layer + 1}` }}
          />
          <details className="disclosure" onToggle={(event) => setLines(event.currentTarget.open)}>
            <summary>What Hush changed in this layer, line by line</summary>
            <div className="lines-panel">{lines ? <ChangedLines trace={state.trace} layer={state.layer} /> : null}</div>
          </details>
        </>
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
