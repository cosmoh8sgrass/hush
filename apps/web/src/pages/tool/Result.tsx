import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BandChart, type CapLine } from '../../charts/BandChart';
import { TimelineChart } from '../../charts/TimelineChart';
import { Notice } from '../../components/Notice';
import { PrintSteps } from '../../components/PrintSteps';
import { QrCode } from '../../components/QrCode';
import { CheckIcon, CopyIcon, DownloadIcon, WarningIcon } from '../../components/icons';
import { plateGcode, type HushRun, type PlateOutcome } from '../../engine';
import {
  formatBytes,
  formatClock,
  formatClockWithDay,
  formatDay,
  formatDuration,
  formatElapsed,
  formatNumber,
  formatPercent,
  plateFileName,
} from '../../lib/format';
import { useCopy } from '../../lib/hooks';
import { levelKey, levelName } from '../../lib/levels';
import {
  aboveCapLines,
  comparisonOf,
  controlledPeaks,
  editLines,
  headline,
  quietLevelLabel,
  reportText,
  SCOPE_NOTE,
  type PeakChange,
} from '../../lib/report';
import { meterLink } from '../../lib/route';
import { LOCAL_MODE } from '../../printer/local';
import { SendToPrinter } from '../../printer/SendToPrinter';
import { LayerReplay } from '../../player/LayerReplay';
import type { Submitted } from './form';

interface ResultProps {
  run: HushRun;
  submitted: Submitted;
  sourceName: string;
  /** The file this result was made from, for the replay. */
  source: Blob;
  /** True when the form no longer matches the options this result was made with. */
  stale: boolean;
}

export function Result({ run, submitted, sourceName, source, stale }: ResultProps) {
  const [plateIndex, setPlateIndex] = useState(0);
  const [printOpen, setPrintOpen] = useState(false);
  const outcome = run.plates[Math.min(plateIndex, run.plates.length - 1)];
  const downloadUrl = useObjectUrl(run.output);
  const [copyState, copy] = useCopy();

  if (!outcome) return null;
  const { report } = outcome;
  const offset = report.utcOffsetMinutes;
  const startAt = report.startAt;
  const level = quietLevelLabel(report);
  const swatch = levelKey(report.policy.id);
  const { lead, follow } = headline(report);
  const changed = report.quietSeconds > 0;

  const text = reportText({
    report,
    sourceName,
    outputName: run.fileName,
    plateName: run.plates.length > 1 ? outcome.name : null,
    firmware: outcome.firmware,
    sample: run.sample,
  });

  return (
    <div className="result">
      {stale ? (
        <Notice tone="info" title="The options have changed since this result was made.">
          Run it again to update the numbers and the quiet file.
        </Notice>
      ) : null}

      {run.plates.length > 1 ? (
        <div className="plate-tabs" role="group" aria-label="Plate shown below">
          {run.plates.map((plate, i) => (
            <button
              key={plate.name}
              type="button"
              className="plate-tabs__tab"
              aria-pressed={i === plateIndex}
              onClick={() => setPlateIndex(i)}
            >
              {plate.name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="headline on-night">
        <span className="headline__moon" aria-hidden="true" />
        <p className="eyebrow">
          {run.sample ? <span className="tag tag--sample">Sample data</span> : 'Predicted'}
        </p>
        <p className="headline__lead">{lead}</p>
        <p className="headline__follow">{follow}</p>
        <p className="headline__source">
          {run.sample
            ? 'These numbers are invented to show the layout. Nothing was simulated. With a real file, times come from the motion planner of firmware 2.2.0.'
            : `Simulated with the motion planner from firmware ${outcome.firmware}. Heating and settling waits are estimates. Hush does not predict sound levels.`}
        </p>
        <div className="result__actions">
          {run.sample ? (
            <button type="button" className="button button--light button--large" disabled>
              <DownloadIcon size={18} /> Download the quiet file
            </button>
          ) : (
            <a
              className="button button--light button--large"
              href={downloadUrl ?? undefined}
              download={run.fileName}
              onClick={() => setPrintOpen(true)}
            >
              <DownloadIcon size={18} /> Download the quiet file
            </a>
          )}
          <button type="button" className="button button--glass button--large" onClick={() => copy(text)}>
            <CopyIcon size={18} /> Copy report as text
          </button>
          <p className="result__file" role="status">
            {copyState === 'copied' ? (
              'Report copied.'
            ) : copyState === 'failed' ? (
              'Copying is blocked in this browser. Use the table views instead.'
            ) : run.sample ? (
              'No file is written with sample data.'
            ) : (
              <>
                <span className="mono">{run.fileName}</span> · {formatBytes(run.output.size)}
                {run.plates.length > 1 ? ` · ${run.plates.length} plates` : ''}
              </>
            )}
          </p>
        </div>
      </div>

      {run.sample ? null : (
        <details className="disclosure" open={printOpen} onToggle={(event) => setPrintOpen(event.currentTarget.open)}>
          <summary>How to print the quiet file</summary>
          <div className="print-panel">
            <PrintSteps
              timed={submitted.quietHours !== null}
              plainFile={
                run.kind === 'gcode3mf' ? (
                  <PlainGcode run={run} outcome={outcome} />
                ) : (
                  'Your quiet file is plain G-code already.'
                )
              }
            />
            {LOCAL_MODE ? <SendToPrinter run={run} outcome={outcome} /> : null}
          </div>
        </details>
      )}

      <Tiles outcome={outcome} sample={run.sample} />

      {report.abBlocks !== null && changed ? <MeterHandOff outcome={outcome} sample={run.sample} /> : null}

      {changed ? <NotChanged outcome={outcome} /> : null}

      {changed && !run.sample ? (
        <LayerReplay key={outcome.name} source={source} sourceName={sourceName} run={run} outcome={outcome} level={level} swatch={swatch} />
      ) : null}

      {report.finishBy ? (
        <Notice
          tone={report.finishBy.met ? 'good' : 'warning'}
          title={`Finish by ${formatClockWithDay(report.finishBy.requested, startAt, offset)}: ${report.finishBy.met ? 'met' : 'not met'}`}
        >
          {report.finishBy.note}
        </Notice>
      ) : null}

      <TimelineChart
        report={report}
        sample={run.sample}
        quietHours={submitted.quietHours}
        marginMinutes={submitted.marginMinutes}
      />

      {changed ? <BandCharts outcome={outcome} level={level} swatch={swatch} sample={run.sample} /> : null}

      <div className="result__columns">
        <section className="panel" aria-labelledby="changes-title">
          <h3 id="changes-title">What was changed</h3>
          <Changes outcome={outcome} />
        </section>
        <section className="panel" aria-labelledby="warnings-title">
          <h3 id="warnings-title">Warnings</h3>
          <Warnings outcome={outcome} />
        </section>
      </div>

      {outcome.slicerEstimateSec !== null && !run.sample ? (
        <p className="muted small">
          The slicer's own estimate for this file was {formatDuration(outcome.slicerEstimateSec)}. Hush predicts{' '}
          {formatDuration(report.before.time)} as sliced, by planning every move the way the firmware does.
        </p>
      ) : null}
    </div>
  );
}

/** A blob URL for the download link, released when the blob changes or the result goes away. */
function useObjectUrl(blob: Blob): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(blob);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [blob]);
  return url;
}

function saveAs(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // The browser has taken the download by the next task; the URL would otherwise pin the file in memory.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** The shown plate of a quiet `.gcode.3mf` as a plain `.gcode` download, which is what the upload route needs. */
function PlainGcode({ run, outcome }: { run: HushRun; outcome: PlateOutcome }) {
  const [state, setState] = useState<'idle' | 'working' | { failed: string }>('idle');
  const name = plateFileName(run.fileName, outcome.name, run.plates.length);
  const save = (): void => {
    setState('working');
    plateGcode(run.output, run.fileName, outcome.name).then(
      (blob) => {
        saveAs(blob, name);
        setState('idle');
      },
      (error: unknown) => setState({ failed: error instanceof Error ? error.message : String(error) }),
    );
  };
  return (
    <span className="plain-gcode">
      <button type="button" className="button button--small" disabled={state === 'working'} onClick={save}>
        <DownloadIcon size={16} /> Save {run.plates.length > 1 ? outcome.name : 'the plate'} as plain G-code
      </button>
      <span className="muted small" role="status">
        {state === 'working' ? 'Unpacking.' : typeof state === 'object' ? `That did not work: ${state.failed}` : <span className="mono">{name}</span>}
      </span>
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="tag">{children}</span>;
}

interface TileProps {
  label: string;
  /** Where the number comes from. Sample data is never labelled as predicted or simulated. */
  tag: 'Predicted' | 'Simulated' | 'Counted' | 'Sample';
  value: ReactNode;
  unit?: string;
  sub: ReactNode;
}

function Tile({ label, tag, value, unit, sub }: TileProps) {
  return (
    <div className="tile">
      <p className="tile__label">
        {label} <Tag>{tag}</Tag>
      </p>
      <p className="tile__value">
        {value}
        {unit ? <span className="tile__unit"> {unit}</span> : null}
      </p>
      <p className="tile__sub">{sub}</p>
    </div>
  );
}

function sameNumber(a: number, b: number): boolean {
  return Math.round(a) === Math.round(b);
}

function Change({ from, to }: { from: number; to: number }) {
  if (sameNumber(from, to)) return <>{formatNumber(to)}</>;
  return (
    <>
      <span className="sr-only">
        from {formatNumber(from)} to {formatNumber(to)}
      </span>
      <span aria-hidden="true">
        <span className="tile__from">{formatNumber(from)}</span>
        <span className="tile__arrow"> → </span>
        {formatNumber(to)}
      </span>
    </>
  );
}

/** The sentence under a before → after tile: what the numbers cover, and what they leave out. */
function peakNote(scope: string, change: PeakChange, unit: string): string {
  const parts = [`${scope}.`];
  if (sameNumber(change.from, change.to)) parts.push('This level does not lower it.');
  if (change.stillReached !== null) {
    parts.push(`Moves Hush could not change reach ${formatNumber(change.stillReached)} ${unit}: see the list below.`);
  }
  return parts.join(' ');
}

function Tiles({ outcome, sample }: { outcome: PlateOutcome; sample: boolean }) {
  const { report } = outcome;
  const from = (tag: TileProps['tag']): TileProps['tag'] => (sample ? 'Sample' : tag);
  const offset = report.utcOffsetMinutes;
  const startAt = report.startAt;
  const peaks = controlledPeaks(report);
  const added = report.timeAddedSeconds;
  const sameDay = formatDay(report.after.finishAt, offset) === formatDay(startAt, offset);
  const policy = report.policy;
  const toolChanges = report.before.stats.toolChanges;
  // With no quiet layer the file is unchanged, and the print's own peaks are the honest thing to show.
  const untouched = report.before.stats;
  const unchangedNote = 'Whole print. No layer is quiet, so nothing was changed.';

  return (
    <div className="tiles">
      <Tile
        label="Time added"
        tag={from('Predicted')}
        value={Math.abs(added) < 30 ? 'none' : `${added < 0 ? '−' : '+'}${formatDuration(added)}`}
        sub={
          Math.abs(added) < 30
            ? `${formatDuration(report.after.time)} in total`
            : `${formatPercent(report.timeAddedPercent)} ${added < 0 ? 'shorter' : 'longer'}, ${formatDuration(report.after.time)} in total`
        }
      />
      <Tile
        label="Finish time"
        tag={from('Predicted')}
        value={formatClock(report.after.finishAt, offset)}
        sub={`${sameDay ? 'Same day' : formatDay(report.after.finishAt, offset)}. As sliced: ${formatClock(report.before.finishAt, offset)}`}
      />
      <Tile
        label="Top speed"
        tag={from('Simulated')}
        value={peaks ? <Change from={peaks.speed.from} to={peaks.speed.to} /> : formatNumber(untouched.peakVelocity)}
        unit="mm/s"
        sub={peaks ? peakNote(peaks.scope, peaks.speed, 'mm/s') : unchangedNote}
      />
      <Tile
        label="Acceleration"
        tag={from('Simulated')}
        value={peaks ? <Change from={peaks.accel.from} to={peaks.accel.to} /> : formatNumber(untouched.peakAccel)}
        unit="mm/s²"
        sub={peaks ? peakNote(peaks.scope, peaks.accel, 'mm/s²') : unchangedNote}
      />
      <Tile
        label="Z acceleration"
        tag={from('Simulated')}
        value={peaks ? <Change from={peaks.zAccel.from} to={peaks.zAccel.to} /> : formatNumber(untouched.zPeakAccel)}
        unit="mm/s²"
        sub={
          peaks
            ? `${peakNote(peaks.scope, peaks.zAccel, 'mm/s²')} Counted over ${formatNumber(peaks.zReversals)} Z reversals.`
            : unchangedNote
        }
      />
      <Tile
        label="Tool changes slowed"
        tag={from('Counted')}
        value={toolChanges === 0 ? '0' : `${formatNumber(report.edits.toolChangesWrapped)} of ${formatNumber(toolChanges)}`}
        sub={
          toolChanges === 0
            ? 'This print has no tool changes.'
            : policy.dockSpeed !== null
              ? `Dock moves capped at ${formatNumber(policy.dockSpeed)} mm/s.`
              : 'This level leaves dock moves as sliced.'
        }
      />
    </div>
  );
}

/** What still runs above the level's caps in the quiet stretches, in the engine's own words. */
function NotChanged({ outcome }: { outcome: PlateOutcome }) {
  const { report } = outcome;
  const lines = aboveCapLines(report);
  return (
    <section className="panel not-changed" aria-labelledby="not-changed-title">
      <h3 id="not-changed-title">What Hush could not change</h3>
      {lines.length === 0 ? (
        <p>The simulation found no move above this level's caps in the quiet stretches.</p>
      ) : (
        <>
          <p className="muted">These moves still run above this level's caps in the quiet stretches.</p>
          <ul className="plain-list plain-list--warnings">
            {lines.map((line) => (
              <li key={line.key}>
                <WarningIcon size={16} />
                <span>
                  {line.note}
                  <span className="not-changed__detail">{line.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small">
        The hotend, mainboard and power-supply fans are out of a file's reach as well, so Hush leaves them alone.
      </p>
    </section>
  );
}

function BandCharts({ outcome, level, swatch, sample }: { outcome: PlateOutcome; level: string; swatch: string; sample: boolean }) {
  const { report, bins } = outcome;
  const compare = comparisonOf(report);
  const policy = report.policy;
  const scope = SCOPE_NOTE[compare.scope];
  const origin = sample ? 'Sample data, not a simulation.' : 'Simulated';
  const afterLabel = `With Hush (${level})`;

  const speedCaps = useMemo<CapLine[]>(() => {
    const caps: CapLine[] = [];
    if (policy.printSpeed !== null) caps.push({ value: policy.printSpeed, label: `Print cap ${formatNumber(policy.printSpeed)}` });
    if (policy.travelSpeed !== null) caps.push({ value: policy.travelSpeed, label: `Travel cap ${formatNumber(policy.travelSpeed)}` });
    return caps;
  }, [policy.printSpeed, policy.travelSpeed]);
  const accelCaps = useMemo<CapLine[]>(
    () => (policy.accel !== null ? [{ value: policy.accel, label: `Cap ${formatNumber(policy.accel)}` }] : []),
    [policy.accel],
  );

  return (
    <div className="chart-pair">
      <BandChart
        title="Time at each speed"
        subtitle={sample ? `${scope} ${origin}` : `${scope} ${origin} toolhead speed of every move, before and after.`}
        quantity="Speed"
        unit="mm/s"
        edges={bins.velocity}
        before={compare.before.secondsAtVelocity}
        after={compare.after.secondsAtVelocity}
        afterLabel={afterLabel}
        afterSwatch={swatch}
        caps={speedCaps}
      />
      <BandChart
        title="Time at each acceleration"
        subtitle={sample ? `${scope} ${origin}` : `${scope} ${origin} time spent speeding up or slowing down, every move.`}
        quantity="Acceleration"
        unit="mm/s²"
        edges={bins.accel}
        before={compare.before.secondsAtAccel}
        after={compare.after.secondsAtAccel}
        afterLabel={afterLabel}
        afterSwatch={swatch}
        caps={accelCaps}
      />
    </div>
  );
}

function Changes({ outcome }: { outcome: PlateOutcome }) {
  const { report } = outcome;
  const lines = editLines(report.edits);
  if (lines.length === 0) {
    return <p>Nothing. The quiet file is the same as the file you dropped.</p>;
  }
  return (
    <>
      <ul className="plain-list">
        {lines.map((line) => (
          <li key={line.key}>
            <CheckIcon size={16} /> {line.text}
          </li>
        ))}
      </ul>
      <p className="muted small">
        Made with "Protect surface finish" {report.protectSurface ? 'on' : 'off'} and "Limit the auxiliary fan"{' '}
        {report.limitAuxFan ? 'on' : 'off'}. Geometry, extrusion and temperatures are not touched. Every changed or added
        line is marked with a <code>; hush</code> comment, so you can search the file for them.
      </p>
    </>
  );
}

function Warnings({ outcome }: { outcome: PlateOutcome }) {
  const warnings = [...outcome.report.warnings.map((w) => w.message), ...outcome.simWarnings.map((w) => w.message)];
  if (warnings.length === 0) return <p>None.</p>;
  return (
    <ul className="plain-list plain-list--warnings">
      {warnings.map((message, i) => (
        <li key={i}>
          <WarningIcon size={16} />
          <span>
            <span className="sr-only">Warning: </span>
            {message}
          </span>
        </li>
      ))}
    </ul>
  );
}

function MeterHandOff({ outcome, sample }: { outcome: PlateOutcome; sample: boolean }) {
  const { report } = outcome;
  const blocks = report.abBlocks ?? [];
  const link = meterLink(location.href, outcome.meterPlan, sample);
  const [copyState, copy] = useCopy();
  const quiet = blocks.filter((block) => block.quiet).length;
  const level = quietLevelLabel(report);
  return (
    <section className="panel handoff" aria-labelledby="handoff-title">
      <div className="handoff__text">
        <h3 id="handoff-title">Measure this print with a phone</h3>
        <ol className="print-steps">
          <li>
            <strong>Open this link on your phone.</strong> Scanning the code is the quick way. It opens the noise meter
            with this print's schedule, so the meter knows which blocks are quiet and which are normal.
          </li>
          <li>
            <strong>Print the quiet file, and tap once</strong> on the phone when the nozzle starts the first layer.
          </li>
          <li>
            <strong>Leave the phone about 1 m from the printer</strong> until the print ends, and keep the room as it
            is.
          </li>
        </ol>
        <p className="handoff__link">
          <a href={link}>{link}</a>
        </p>
        <div className="result__actions">
          <button type="button" className="button button--small" onClick={() => copy(link)}>
            <CopyIcon size={16} /> Copy link
          </button>
          <span role="status" className="muted small">
            {copyState === 'copied' ? 'Link copied.' : copyState === 'failed' ? 'Copying is blocked in this browser.' : ''}
          </span>
        </div>
        <p className="muted small">
          The schedule is in the part of the link after the # sign. Browsers keep that part to themselves: it is not sent
          to the server.
        </p>
        <details className="disclosure">
          <summary>
            The block plan: {blocks.length - quiet} normal and {quiet} {level}
          </summary>
          <div className="table-scroll">
            <table className="data-table">
              <caption className="sr-only">Blocks of the A/B test, in print order. Times are predicted.</caption>
              <thead>
                <tr>
                  <th scope="col" className="num">
                    Block
                  </th>
                  <th scope="col">Mode</th>
                  <th scope="col" className="num">
                    Starts after
                  </th>
                  <th scope="col" className="num">
                    Lasts
                  </th>
                  <th scope="col" className="num">
                    Layers
                  </th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((block) => (
                  <tr key={block.index}>
                    <td className="num">{block.index + 1}</td>
                    <td>
                      <span className={`legend__swatch level-fill--${levelKey(block.level)}`} aria-hidden="true" />{' '}
                      {levelName(block.level, report.policy)}
                    </td>
                    <td className="num">{formatElapsed(block.start)}</td>
                    <td className="num">{formatElapsed(block.end - block.start)}</td>
                    <td className="num">
                      {block.firstLayer + 1}–{block.lastLayer + 1}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Predicted times from the start of the print, as hours, minutes and seconds. The layers before the first
              block print as sliced.
            </p>
          </div>
        </details>
      </div>
      <div className="handoff__code">
        <QrCode text={link} label="QR code that opens the noise meter with this print's schedule" />
      </div>
    </section>
  );
}
