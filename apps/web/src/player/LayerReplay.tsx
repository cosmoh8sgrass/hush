import { joltsOf } from '@u1-hush/core';
import { useEffect, useMemo, useState } from 'react';
import { Notice } from '../components/Notice';
import { isCancelled, type Desk, type LayerTrace, type PlateOutcome, type PrintShape } from '../engine';
import { ErrorText } from '../i18n/ErrorText';
import { useWords } from '../i18n/tool';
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
  const { replay: t, picker, player, video, format } = useWords();
  const { report } = outcome;
  const { layers } = report;
  const quiet = useMemo(() => layers.filter((l) => l.level !== 'normal').map((l) => l.index), [layers]);
  const [picked, setLayer] = useState(quiet[quiet.length >> 1] ?? 0);
  // Other hours can leave the picked layer as sliced.
  const layer = quiet.includes(picked) ? picked : (quiet[quiet.length >> 1] ?? 0);
  const [state, setState] = useState<{ of: PlateOutcome; layer: number; trace: LayerTrace } | { of: PlateOutcome; layer: number; failed: unknown } | null>(null);
  // What was there before stays until the new one is worked out, so that nothing jumps.
  const working = state === null || state.of !== outcome || state.layer !== layer;

  useEffect(() => {
    let live = true;
    trace(outcome, layer).then(
      (found) => live && setState({ of: outcome, layer, trace: found }),
      (error: unknown) => {
        if (live && !isCancelled(error)) setState({ of: outcome, layer, failed: error });
      },
    );
    return () => {
      live = false;
    };
  }, [trace, outcome, layer]);

  const [lines, setLines] = useState(false);
  const position = Math.max(0, quiet.indexOf(layer));
  const plan = layers[layer];
  const clock = plan ? format.clock(report.startAt + plan.startTime * 1000, report.utcOffsetMinutes) : '';
  const jolts = joltsOf(report);
  const extent = quiet.length === layers.length ? 'whole' : 'quiet';
  return (
    <section className="panel" aria-labelledby="replay-title" aria-busy={working}>
      <div className="hear">
        <div className="hear__words">
          <h3 id="replay-title">{t.title}</h3>
          <dl className="jolt-counts">
            <div>
              <dt>
                <span className="legend__swatch level-fill--normal" aria-hidden="true" /> {t.sliced}
              </dt>
              <dd>
                {format.number(jolts.before)} <span>{t.jolts(jolts.before)}</span>
              </dd>
            </div>
            <div>
              <dt>
                <span className={`legend__swatch level-fill--${swatch}`} aria-hidden="true" /> {t.hush}
              </dt>
              <dd>
                {format.number(jolts.after)} <span>{t.jolts(jolts.after)}</span>
              </dd>
            </div>
          </dl>
          <p className="muted small">{format.join(t.where[extent], picker.joltNote, t.press)}</p>
        </div>
        {shape ? (
          <figure className="hear__print">
            <PrintPicture shape={shape} layers={layers} layer={layer} size={220} />
            <figcaption>{t.picture[extent]}</figcaption>
          </figure>
        ) : null}
      </div>
      <JoltStrip report={report} layer={layer} onPick={setLayer} />
      <label className="replay__layer">
        <span>{t.layer(<span className="mono">{layer + 1}</span>, layers.length, clock)}</span>
        <input
          type="range"
          min={0}
          max={Math.max(0, quiet.length - 1)}
          value={position}
          aria-valuetext={t.layerSaid(layer + 1, clock, format.number(plan?.sliced.hardStarts ?? 0), format.number(plan?.hardStarts ?? 0))}
          onChange={(event) => setLayer(quiet[Number(event.currentTarget.value)] ?? layer)}
        />
      </label>
      {state && 'trace' in state ? (
        <>
          <MotionPlayer
            pair={state.trace.pair}
            words={player}
            afterLabel={level}
            afterKey={swatch}
            video={{ words: video, title: name, layer: state.layer + 1, layers: layers.length, fileName: `${name}_layer-${state.layer + 1}` }}
          />
          <details className="disclosure" onToggle={(event) => setLines(event.currentTarget.open)}>
            <summary>{t.lines}</summary>
            <div className="lines-panel">{lines ? <ChangedLines trace={state.trace} layer={state.layer} /> : null}</div>
          </details>
        </>
      ) : state ? (
        <Notice tone="error">
          {t.failed} <ErrorText error={state.failed} />
        </Notice>
      ) : (
        <p role="status" className="muted">
          {t.planning}
        </p>
      )}
    </section>
  );
}
