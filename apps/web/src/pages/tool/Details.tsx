import { bandsText, LEVELS, type HushReport } from '@u1-hush/core';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { BandChart, type CapLine, type Shade } from '../../charts/BandChart';
import { QrCode } from '../../components/QrCode';
import { BellIcon, CheckIcon, CopyIcon, DownloadIcon, PhoneIcon, WarningIcon } from '../../components/icons';
import type { Desk, HushRun, PlateOutcome, PrintShape } from '../../engine';
import { calendarEntry } from '../../lib/calendar';
import { saveBlob, shareOrSave } from '../../lib/download';
import { formatClockWithDay, formatDuration, formatElapsed, formatNumber, plateFileName } from '../../lib/format';
import { useCopy } from '../../lib/hooks';
import { levelKey, levelName } from '../../lib/levels';
import { aboveCapLines, comparisonOf, controlledPeaks, editLines, limitLines, quietLevelLabel, reportText, SCOPE_NOTE, type PeakChange } from '../../lib/report';
import { followLink, meterLink } from '../../lib/route';
import { levelRuns } from '../../lib/timeline';
import { NightHandOff } from '../../meter/HandOff';
import { LOCAL_MODE } from '../../printer/local';
import { LayerReplay } from '../../player/LayerReplay';
import { shareCard } from '../../player/shareCard';
import type { Answer } from './answer';
import { MARGIN_MINUTES } from './form';
import { Proof } from './Proof';
import { WhereFrom } from './WhereFrom';

interface DetailsProps {
  run: HushRun;
  outcome: PlateOutcome;
  trace: Desk['trace'];
  shape: PrintShape | undefined;
  answer: Answer;
  /** The file as sliced. */
  sliced: Blob;
  /** Name of the file as it was opened. */
  sourceName: string;
  /** True while a newer file is being made. */
  stale: boolean;
}

/** Everything about the quiet file that is worked out move by move. */
export const Details = memo(function Details({ run, outcome, trace, shape, answer, sliced, sourceName, stale }: DetailsProps) {
  const [copyState, copy] = useCopy();
  const [following, setFollowing] = useState(false);
  const { report } = outcome;
  const level = quietLevelLabel(report);
  const swatch = levelKey(report.policies.length === 1 ? report.policy.id : 'own');
  const changed = report.quietSeconds > 0;

  const text = (): string =>
    reportText({
      report,
      sourceName,
      outputName: run.fileName,
      plateName: run.plates.length > 1 ? outcome.name : null,
      firmware: outcome.firmware,
    });

  const name = plateFileName(sourceName, outcome.name, run.plates.length).replace(/\.gcode$/, '');
  const share = async (): Promise<void> => {
    const site = LOCAL_MODE ? null : `${location.host}${location.pathname}`.replace(/\/$/, '');
    await shareOrSave(await shareCard({ report, shape, ...answer, site }), `${name}_hush.png`, `${answer.lead} ${answer.done} ${answer.follow}`);
  };
  const remind = (): void => {
    const at = (seconds: number): number => report.startAt + seconds * 1000;
    const quiet = levelRuns(report.layers).filter((run) => run.level !== 'normal').map(({ start, end }) => ({ start: at(start), end: at(end) }));
    const entry = calendarEntry({ name, startAt: report.startAt, finishAt: report.after.finishAt, quiet, utcOffsetMinutes: report.utcOffsetMinutes }, Date.now());
    saveBlob(new Blob([entry], { type: 'text/calendar' }), `${name}.ics`);
  };

  return (
    <div className={`result${stale ? ' result--stale' : ''}`} aria-busy={stale}>
      {report.abBlocks !== null && changed ? <MeterHandOff outcome={outcome} /> : null}
      <Tiles outcome={outcome} />
      {changed ? <LayerReplay key={outcome.name} trace={trace} shape={shape} outcome={outcome} level={level} swatch={swatch} name={name} /> : null}
      <WhereFrom outcome={outcome} sliced={sliced} sourceName={sourceName} />
      {changed ? <NotChanged outcome={outcome} /> : null}
      {changed ? <BandCharts outcome={outcome} level={level} swatch={swatch} /> : null}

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

      {changed ? <Proof sliced={sliced} outcome={outcome} /> : null}

      {report.switches.length > 0 ? <Switches report={report} /> : null}

      {report.abBlocks === null ? <NightHandOff encodedPlan={outcome.meterPlan} /> : null}

      <div className="result__foot">
        <div className="result__actions">
          {changed ? (
            <button type="button" className="button" onClick={() => void share()}>
              <DownloadIcon size={18} /> Save as a picture
            </button>
          ) : null}
          <button type="button" className="button" onClick={remind}>
            <BellIcon size={18} /> Put it in the calendar
          </button>
          {PHONE_CAN_OPEN ? (
            <button type="button" className="button" aria-expanded={following} onClick={() => setFollowing(!following)}>
              <PhoneIcon size={18} /> Follow it on your phone
            </button>
          ) : null}
          <button type="button" className="button" onClick={() => copy(text())}>
            <CopyIcon size={18} /> Copy the report as text
          </button>
        </div>
        <span role="status" className="muted small">
          {copyState === 'copied' ? 'Copied.' : copyState === 'failed' ? 'Copying is blocked in this browser.' : ''}
        </span>
        {following ? <FollowHandOff link={followLink(location.href, { name, plan: outcome.meterPlan, startAt: report.startAt })} /> : null}
        <p className="muted small">
          Simulated with the motion planner from firmware {outcome.firmware}. Heating and settling waits are estimates. Hush does not predict sound levels.
          {outcome.slicerEstimateSec !== null
            ? ` The slicer's own estimate for this file was ${formatDuration(outcome.slicerEstimateSec)}. Hush predicts ${formatDuration(report.before.time)} as sliced, by planning every move the way the firmware does.`
            : ''}
        </p>
      </div>
    </div>
  );
});

/** The shown plate as a plain `.gcode` download, which is what the upload route needs. */
export function PlainGcode({ run, outcome, onSave }: { run: HushRun; outcome: PlateOutcome; onSave: () => void }) {
  if (run.kind === 'gcode') return <>Your quiet file is plain G-code already.</>;
  const name = plateFileName(run.fileName, outcome.name, run.plates.length);
  return (
    <span className="plain-gcode">
      <button type="button" className="button button--small" onClick={onSave}>
        <DownloadIcon size={16} /> Save {run.plates.length > 1 ? outcome.name : 'the plate'} as plain G-code
      </button>
      <span className="muted small mono">{name}</span>
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="tag">{children}</span>;
}

interface TileProps {
  label: string;
  /** Where the number comes from. */
  tag: 'Simulated' | 'Counted';
  value: ReactNode;
  unit?: string;
  sub: ReactNode;
  wide?: boolean;
}

function Tile({ label, tag, value, unit, sub, wide = false }: TileProps) {
  return (
    <div className={wide ? 'tile tile--wide' : 'tile'}>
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

function Change({ from, to, format = formatNumber }: { from: number; to: number; format?: (value: number) => string }) {
  if (sameNumber(from, to)) return <>{format(to)}</>;
  return (
    <>
      <span className="sr-only">
        from {format(from)} to {format(to)}
      </span>
      <span aria-hidden="true">
        <span className="tile__from">{format(from)}</span>
        <span className="tile__arrow"> → </span>
        {format(to)}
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

function Tiles({ outcome }: { outcome: PlateOutcome }) {
  const { report } = outcome;
  const peaks = controlledPeaks(report);
  const policy = report.policy;
  const toolChanges = report.before.stats.toolChanges;
  // With no quiet layer the file is unchanged, and the print's own peaks are the honest thing to show.
  const untouched = report.before.stats;
  const unchangedNote = 'Whole print. No layer is quiet, so nothing was changed.';

  return (
    <div className="tiles">
      <Tile
        label="Top speed"
        tag="Simulated"
        value={peaks ? <Change from={peaks.speed.from} to={peaks.speed.to} /> : formatNumber(untouched.peakVelocity)}
        unit="mm/s"
        sub={peaks ? peakNote(peaks.scope, peaks.speed, 'mm/s') : unchangedNote}
      />
      <Tile
        label="Acceleration"
        tag="Simulated"
        value={peaks ? <Change from={peaks.accel.from} to={peaks.accel.to} /> : formatNumber(untouched.peakAccel)}
        unit="mm/s²"
        sub={peaks ? peakNote(peaks.scope, peaks.accel, 'mm/s²') : unchangedNote}
      />
      <Tile
        label="Z acceleration"
        tag="Simulated"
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
        tag="Counted"
        value={toolChanges === 0 ? '0' : `${formatNumber(report.edits.toolChangesWrapped)} of ${formatNumber(toolChanges)}`}
        sub={
          toolChanges === 0
            ? 'This print has no tool changes.'
            : policy.dockSpeed !== null
              ? `Dock moves capped at ${report.policies.map(({ dockSpeed }) => formatNumber(dockSpeed ?? 0)).join(' and ')} mm/s.`
              : 'This level leaves dock moves as sliced.'
        }
      />
      {report.avoided ? (
        <Tile
          wide
          label={`Time at ${bandsText(report.avoided.bands)} mm/s, where your printer is loud`}
          tag="Simulated"
          value={<Change from={report.avoided.before} to={report.avoided.after} format={formatDuration} />}
          sub="In the quiet layers. What is left is the toolhead speeding up and slowing down through these speeds, and moves whose speed Hush does not set."
        />
      ) : null}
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

function BandCharts({ outcome, level, swatch }: { outcome: PlateOutcome; level: string; swatch: string }) {
  const { report, bins } = outcome;
  const compare = comparisonOf(report);
  // Two levels have two caps each, and the chart is of both together.
  const policy = report.policies.length === 1 ? report.policy : LEVELS.normal;
  const scope = SCOPE_NOTE[compare.scope];
  const afterLabel = `With Hush (${level})`;

  const speedCaps = useMemo<CapLine[]>(() => {
    const caps: CapLine[] = [];
    if (policy.printSpeed !== null) caps.push({ value: policy.printSpeed, label: `Print cap ${formatNumber(policy.printSpeed)}` });
    if (policy.travelSpeed !== null) caps.push({ value: policy.travelSpeed, label: `Travel cap ${formatNumber(policy.travelSpeed)}` });
    return caps;
  }, [policy.printSpeed, policy.travelSpeed]);
  const loud = useMemo<Shade[]>(() => (report.avoided?.bands ?? []).map(({ from, to }) => ({ from, to, label: 'Loud here' })), [report.avoided]);
  const accelCaps = useMemo<CapLine[]>(
    () => (policy.accel !== null ? [{ value: policy.accel, label: `Cap ${formatNumber(policy.accel)}` }] : []),
    [policy.accel],
  );

  return (
    <div className="chart-pair">
      <BandChart
        title="Time at each speed"
        subtitle={`${scope} Simulated toolhead speed of every move, before and after.`}
        quantity="Speed"
        unit="mm/s"
        edges={bins.velocity}
        before={compare.before.secondsAtVelocity}
        after={compare.after.secondsAtVelocity}
        afterLabel={afterLabel}
        afterSwatch={swatch}
        caps={speedCaps}
        shades={loud}
      />
      <BandChart
        title="Time at each acceleration"
        subtitle={`${scope} Simulated time spent speeding up or slowing down, every move.`}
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
      <dl className="limits-used">
        {limitLines(report).map((line) => (
          <div key={line.id}>
            <dt>
              <span className={`legend__swatch level-fill--${levelKey(line.id)}`} aria-hidden="true" /> {line.name}
            </dt>
            <dd>{line.text}</dd>
          </div>
        ))}
      </dl>
      <ul className="plain-list">
        {lines.map((line) => (
          <li key={line.key}>
            <CheckIcon size={16} /> {line.text}
          </li>
        ))}
      </ul>
      <p className="muted small">
        Made with "Protect surface finish" {report.protectSurface ? 'on' : 'off'}, "Limit the auxiliary fan"{' '}
        {report.limitAuxFan ? 'on' : 'off'} and "Quiet the top cover's fan" {report.limitCoverFan ? 'on' : 'off'}. Geometry, extrusion and temperatures are not touched. Every changed or added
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

/** Every place where the print changes level, for reading the clock times against the layers. */
function Switches({ report }: { report: HushReport }) {
  const { switches, startAt, utcOffsetMinutes: offset } = report;
  return (
    <details className="disclosure">
      <summary>
        {switches.length === 1 ? 'The one mode switch' : `All ${switches.length} mode switches`}, with layer and height
      </summary>
      <div className="table-scroll">
        <table className="data-table">
          <caption className="sr-only">Mode switches. Times are predicted.</caption>
          <thead>
            <tr>
              <th scope="col">Clock time</th>
              <th scope="col" className="num">
                Layer
              </th>
              <th scope="col" className="num">
                Height
              </th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            {switches.map((s) => (
              <tr key={s.layer}>
                <th scope="row" className="num">
                  {formatClockWithDay(s.atClock, startAt, offset)}
                </th>
                <td className="num">{s.layer + 1}</td>
                <td className="num">{s.z.toFixed(2)} mm</td>
                <td>
                  {levelName(s.from)} to {levelName(s.to)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">The level only changes between layers. A layer that touches the quiet hours, with a {MARGIN_MINUTES} minute margin on each side, is printed quiet.</p>
    </details>
  );
}

/** A page this computer serves to itself is not there for a phone. */
const PHONE_CAN_OPEN = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || import.meta.env.DEV;

function FollowHandOff({ link }: { link: string }) {
  const [copyState, copy] = useCopy();
  return (
    <section className="panel handoff" aria-labelledby="follow-title">
      <div className="handoff__text">
        <h3 id="follow-title">Follow this print on your phone</h3>
        <p>Scan the code when you start the print. The page then says how long it stays quiet and when it is done, on your bedside table too. It needs no connection to the printer.</p>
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
        <p className="muted small">The plan is in the part of the link after the # sign, which browsers do not send to the server.</p>
      </div>
      <div className="handoff__code">
        <QrCode text={link} label="QR code that opens a page to follow this print" />
      </div>
    </section>
  );
}

function MeterHandOff({ outcome }: { outcome: PlateOutcome }) {
  const { report } = outcome;
  const blocks = report.abBlocks ?? [];
  const link = meterLink(location.href, outcome.meterPlan);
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
                      {levelName(block.level)}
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
