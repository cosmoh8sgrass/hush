import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BandChart, type CapLine } from '../../charts/BandChart';
import { TimelineChart } from '../../charts/TimelineChart';
import { Notice } from '../../components/Notice';
import { QrCode } from '../../components/QrCode';
import { CheckIcon, CopyIcon, DownloadIcon, WarningIcon } from '../../components/icons';
import type { HushRun, PlateOutcome } from '../../engine';
import {
  formatBytes,
  formatClock,
  formatClockWithDay,
  formatDay,
  formatDuration,
  formatNumber,
  formatPercent,
} from '../../lib/format';
import { useCopy } from '../../lib/hooks';
import { levelKey } from '../../lib/levels';
import { comparisonOf, editLines, headline, quietLevelLabel, reportText, SCOPE_TEXT } from '../../lib/report';
import { meterLink } from '../../lib/route';
import type { Submitted } from './form';

interface ResultProps {
  run: HushRun;
  submitted: Submitted;
  sourceName: string;
  /** True when the form no longer matches the options this result was made with. */
  stale: boolean;
}

export function Result({ run, submitted, sourceName, stale }: ResultProps) {
  const [plateIndex, setPlateIndex] = useState(0);
  const outcome = run.plates[Math.min(plateIndex, run.plates.length - 1)];
  const downloadUrl = useObjectUrl(run.output);
  const [copyState, copy] = useCopy();

  if (!outcome) return null;
  const { report } = outcome;
  const offset = report.utcOffsetMinutes;
  const startAt = report.startAt;
  const level = quietLevelLabel(report);
  const swatch = levelKey(report.policy.id);
  const { lead, follow } = headline(report, submitted.abBlockSeconds);
  const changed = report.quietSeconds > 0;

  const text = reportText({
    report,
    sourceName,
    outputName: run.fileName,
    plateName: run.plates.length > 1 ? outcome.name : null,
    firmware: outcome.firmware,
    abBlockSeconds: submitted.abBlockSeconds,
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

      <div className="headline">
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
      </div>

      <div className="result__actions">
        {run.sample ? (
          <button type="button" className="button button--primary" disabled>
            <DownloadIcon size={18} /> Download the quiet file
          </button>
        ) : (
          <a className="button button--primary" href={downloadUrl ?? undefined} download={run.fileName}>
            <DownloadIcon size={18} /> Download the quiet file
          </a>
        )}
        <button type="button" className="button" onClick={() => copy(text)}>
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

      <Tiles outcome={outcome} submitted={submitted} sample={run.sample} />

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

      {report.abBlocks !== null && changed ? (
        <MeterHandOff encodedPlan={outcome.plan.encoded} sample={run.sample} />
      ) : null}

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

function Change({ from, to }: { from: number; to: number }) {
  if (Math.round(from) === Math.round(to)) return <>{formatNumber(to)}</>;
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

function Tiles({ outcome, submitted, sample }: { outcome: PlateOutcome; submitted: Submitted; sample: boolean }) {
  const { report } = outcome;
  const from = (tag: TileProps['tag']): TileProps['tag'] => (sample ? 'Sample' : tag);
  const offset = report.utcOffsetMinutes;
  const startAt = report.startAt;
  const compare = comparisonOf(report);
  const scope = SCOPE_TEXT[compare.scope].sentence;
  const added = report.timeAddedSeconds;
  const sameDay = formatDay(report.after.finishAt, offset) === formatDay(startAt, offset);
  const policy = report.policy;
  const wallsKept =
    submitted.protectSurface && policy.accel !== null && compare.after.peakAccel > policy.accel
      ? ' Outer walls keep their sliced value.'
      : '';
  const toolChanges = report.before.stats.toolChanges;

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
        value={<Change from={compare.before.peakVelocity} to={compare.after.peakVelocity} />}
        unit="mm/s"
        sub={`${scope}.`}
      />
      <Tile
        label="Peak acceleration"
        tag={from('Simulated')}
        value={<Change from={compare.before.peakAccel} to={compare.after.peakAccel} />}
        unit="mm/s²"
        sub={`${scope}.${wallsKept}`}
      />
      <Tile
        label="Z acceleration"
        tag={from('Simulated')}
        value={<Change from={compare.before.zPeakAccel} to={compare.after.zPeakAccel} />}
        unit="mm/s²"
        sub={`${scope}, over ${formatNumber(compare.after.zReversals)} Z reversals.`}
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

function BandCharts({ outcome, level, swatch, sample }: { outcome: PlateOutcome; level: string; swatch: string; sample: boolean }) {
  const { report, bins } = outcome;
  const compare = comparisonOf(report);
  const policy = report.policy;
  const scope = SCOPE_TEXT[compare.scope].note;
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
        subtitle={sample ? `${scope} ${origin}` : `${scope} ${origin} toolhead speed, before and after.`}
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
        subtitle={sample ? `${scope} ${origin}` : `${scope} ${origin} time spent speeding up or slowing down.`}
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
  const lines = editLines(outcome.report.edits);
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
        Geometry, extrusion and temperatures are not touched. Every changed or added line is marked with a{' '}
        <code>; hush</code> comment, so you can search the file for them.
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

function MeterHandOff({ encodedPlan, sample }: { encodedPlan: string; sample: boolean }) {
  const link = meterLink(location.href, encodedPlan, sample);
  const [copyState, copy] = useCopy();
  return (
    <section className="panel handoff" aria-labelledby="handoff-title">
      <div className="handoff__text">
        <h3 id="handoff-title">Measure this print</h3>
        <p>
          Scan this code with the phone you will use as the meter. It opens the noise meter with this print's schedule, so
          the meter knows which blocks are quiet and which are normal.
        </p>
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
      </div>
      <div className="handoff__code">
        <QrCode text={link} label="QR code that opens the noise meter with this print's schedule" />
      </div>
    </section>
  );
}
