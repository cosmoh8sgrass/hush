import { LEVELS, printCalendar, type HushReport } from '@u1-hush/core';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { BandChart, type CapLine, type Shade } from '../../charts/BandChart';
import { QrCode } from '../../components/QrCode';
import { BellIcon, CheckIcon, CopyIcon, DownloadIcon, PhoneIcon, WarningIcon } from '../../components/icons';
import type { Desk, EngineOptions, HushRun, PlateOutcome, PrintShape } from '../../engine';
import { saveCalendar, shareOrSave } from '../../lib/download';
import { useWords, type ToolWords } from '../../i18n/tool';
import { formatElapsed, plateFileName } from '../../lib/format';
import { useCopy } from '../../lib/hooks';
import { levelKey, levelNameIn } from '../../lib/levels';
import { aboveCapLines, comparisonOf, controlledPeaks, editLines, everyLayerQuiet, limitLines, quietLevelLabel, reportText, type PeakChange } from '../../lib/report';
import { followLink, meterLink } from '../../lib/route';
import { levelRuns } from '../../lib/timeline';
import { nightLink } from '../../meter/modes';
import { LOCAL_MODE } from '../../printer/local';
import { LayerReplay } from '../../player/LayerReplay';
import { shareCard } from '../../player/shareCard';
import { answerOf, previewFrom } from './answer';
import { MARGIN_MINUTES } from './form';
import { Proof } from './Proof';
import { WhereFrom } from './WhereFrom';

interface DetailsProps {
  run: HushRun;
  outcome: PlateOutcome;
  trace: Desk['trace'];
  shape: PrintShape | undefined;
  /** What the file was made with. */
  options: EngineOptions;
  /** The file as sliced. */
  sliced: Blob;
  /** Name of the file as it was opened. */
  sourceName: string;
  /** True while a newer file is being made. */
  stale: boolean;
}

/** Everything about the quiet file that is worked out move by move. */
export const Details = memo(function Details({ run, outcome, trace, shape, options, sliced, sourceName, stale }: DetailsProps) {
  const words = useWords();
  const { foot: t, copy: copying, format } = words;
  const [copyState, copy] = useCopy();
  const [following, setFollowing] = useState(false);
  const { report } = outcome;
  const level = quietLevelLabel(report, words);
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
  // The picture and the text go to people who may not read the language of the page, a forum above all, so both are in English.
  const share = async (): Promise<void> => {
    const answer = answerOf(previewFrom(report), options);
    const site = LOCAL_MODE ? null : `${location.host}${location.pathname}`.replace(/\/$/, '');
    await shareOrSave(await shareCard({ report, shape, ...answer, site }), `${name}_hush.png`, `${answer.lead} ${answer.done} ${answer.follow}`);
  };
  const remind = (): void => {
    const at = (seconds: number): number => report.startAt + seconds * 1000;
    const quiet = levelRuns(report.layers).filter((run) => run.level !== 'normal').map(({ start, end }) => ({ start: at(start), end: at(end) }));
    const { quietHours = [] } = options;
    const { startAt, utcOffsetMinutes } = report;
    const clock = (time: number): string => format.clockWithDay(time, startAt, utcOffsetMinutes);
    saveCalendar(printCalendar({ name, startAt, finishAt: report.after.finishAt, quiet }, { quietHours, utcOffsetMinutes }, clock, Date.now(), words.calendar), name);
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
          <h3 id="changes-title">{words.changes.title}</h3>
          <Changes outcome={outcome} />
        </section>
        <section className="panel" aria-labelledby="warnings-title">
          <h3 id="warnings-title">{words.warnings.title}</h3>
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
              <DownloadIcon size={18} /> {t.picture}
            </button>
          ) : null}
          <button type="button" className="button" onClick={remind}>
            <BellIcon size={18} /> {t.calendar}
          </button>
          {PHONE_CAN_OPEN ? (
            <button type="button" className="button" aria-expanded={following} onClick={() => setFollowing(!following)}>
              <PhoneIcon size={18} /> {t.follow}
            </button>
          ) : null}
          <button type="button" className="button" onClick={() => copy(text())}>
            <CopyIcon size={18} /> {t.report}
          </button>
        </div>
        <span role="status" className="muted small">
          {copyState === 'copied' ? copying.copied : copyState === 'failed' ? copying.blocked : ''}
        </span>
        {following ? <FollowHandOff link={followLink(location.href, { name, plan: outcome.meterPlan, startAt: report.startAt })} /> : null}
        <p className="muted small">
          {format.join(t.about(outcome.firmware), outcome.slicerEstimateSec === null ? '' : t.estimate(format.duration(outcome.slicerEstimateSec), format.duration(report.before.time)))}
        </p>
      </div>
    </div>
  );
});

/** The shown plate as a plain `.gcode` download, which is what the upload route needs. */
export function PlainGcode({ run, outcome, onSave }: { run: HushRun; outcome: PlateOutcome; onSave: () => void }) {
  const { plain: t } = useWords();
  if (run.kind === 'gcode') return <>{t.already}</>;
  const name = plateFileName(run.fileName, outcome.name, run.plates.length);
  return (
    <span className="plain-gcode">
      <button type="button" className="button button--small" onClick={onSave}>
        <DownloadIcon size={16} /> {t.save(run.plates.length > 1 ? outcome.name : null)}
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
  tag: 'simulated' | 'counted';
  value: ReactNode;
  unit?: string;
  sub: ReactNode;
  wide?: boolean;
}

function Tile({ label, tag, value, unit, sub, wide = false }: TileProps) {
  const { tiles: t } = useWords();
  return (
    <div className={wide ? 'tile tile--wide' : 'tile'}>
      <p className="tile__label">
        {label} <Tag>{t[tag]}</Tag>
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

function Change({ from, to, format }: { from: number; to: number; format: (value: number) => string }) {
  const { tiles: t } = useWords();
  if (sameNumber(from, to)) return <>{format(to)}</>;
  return (
    <>
      <span className="sr-only">{t.changed(format(from), format(to))}</span>
      <span aria-hidden="true">
        <span className="tile__from">{format(from)}</span>
        <span className="tile__arrow"> → </span>
        {format(to)}
      </span>
    </>
  );
}

function Tiles({ outcome }: { outcome: PlateOutcome }) {
  const { tiles: t, format } = useWords();
  const { report } = outcome;
  const scope = everyLayerQuiet(report) ? t.scope.whole : t.scope.quiet;
  /** The sentence under a before → after tile: what the numbers cover, and what they leave out. */
  const peakNote = (change: PeakChange, unit: string, more = ''): string =>
    format.join(scope, sameNumber(change.from, change.to) ? t.notLowered : '', change.stillReached === null ? '' : t.stillReached(format.number(change.stillReached), unit), more);
  const peaks = controlledPeaks(report);
  const policy = report.policy;
  const toolChanges = report.before.stats.toolChanges;
  // With no quiet layer the file is unchanged, and the print's own peaks are the honest thing to show.
  const untouched = report.before.stats;

  return (
    <div className="tiles">
      <Tile
        label={t.speed}
        tag="simulated"
        value={peaks ? <Change from={peaks.speed.from} to={peaks.speed.to} format={format.number} /> : format.number(untouched.peakVelocity)}
        unit="mm/s"
        sub={peaks ? peakNote(peaks.speed, 'mm/s') : t.unchanged}
      />
      <Tile
        label={t.accel}
        tag="simulated"
        value={peaks ? <Change from={peaks.accel.from} to={peaks.accel.to} format={format.number} /> : format.number(untouched.peakAccel)}
        unit="mm/s²"
        sub={peaks ? peakNote(peaks.accel, 'mm/s²') : t.unchanged}
      />
      <Tile
        label={t.zAccel}
        tag="simulated"
        value={peaks ? <Change from={peaks.zAccel.from} to={peaks.zAccel.to} format={format.number} /> : format.number(untouched.zPeakAccel)}
        unit="mm/s²"
        sub={
          peaks ? peakNote(peaks.zAccel, 'mm/s²', t.zReversals(format.number(peaks.zReversals))) : t.unchanged
        }
      />
      <Tile
        label={t.toolChanges}
        tag="counted"
        value={toolChanges === 0 ? '0' : t.of(format.number(report.edits.toolChangesWrapped), format.number(toolChanges))}
        sub={
          toolChanges === 0
            ? t.noToolChanges
            : policy.dockSpeed !== null
              ? t.dock(report.policies.map(({ dockSpeed }) => format.number(dockSpeed ?? 0)))
              : t.dockFree
        }
      />
      {report.avoided ? (
        <Tile
          wide
          label={t.avoided(format.bands(report.avoided.bands))}
          tag="simulated"
          value={<Change from={report.avoided.before} to={report.avoided.after} format={format.duration} />}
          sub={t.avoidedAbout}
        />
      ) : null}
    </div>
  );
}

/** What still runs above the level's caps in the quiet stretches, and why. */
function NotChanged({ outcome }: { outcome: PlateOutcome }) {
  const { report } = outcome;
  const words = useWords();
  const { notChanged: t } = words;
  const lines = aboveCapLines(report, words);
  return (
    <section className="panel not-changed" aria-labelledby="not-changed-title">
      <h3 id="not-changed-title">{t.title}</h3>
      {lines.length === 0 ? (
        <p>{t.none}</p>
      ) : (
        <>
          <p className="muted">{t.some}</p>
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
      <p className="muted small">{t.fans}</p>
    </section>
  );
}

function BandCharts({ outcome, level, swatch }: { outcome: PlateOutcome; level: string; swatch: string }) {
  const { charts: t, format } = useWords();
  const { report, bins } = outcome;
  const compare = comparisonOf(report);
  // Two levels have two caps each, and the chart is of both together.
  const policy = report.policies.length === 1 ? report.policy : LEVELS.normal;
  const scope = t.scope[compare.scope];
  const afterLabel = t.withHush(level);

  const speedCaps = useMemo<CapLine[]>(() => {
    const caps: CapLine[] = [];
    if (policy.printSpeed !== null) caps.push({ value: policy.printSpeed, label: t.printCap(format.number(policy.printSpeed)) });
    if (policy.travelSpeed !== null) caps.push({ value: policy.travelSpeed, label: t.travelCap(format.number(policy.travelSpeed)) });
    return caps;
  }, [policy.printSpeed, policy.travelSpeed, t, format]);
  const loud = useMemo<Shade[]>(() => (report.avoided?.bands ?? []).map(({ from, to }) => ({ from, to, label: t.loud })), [report.avoided, t]);
  const accelCaps = useMemo<CapLine[]>(
    () => (policy.accel !== null ? [{ value: policy.accel, label: t.cap(format.number(policy.accel)) }] : []),
    [policy.accel, t, format],
  );

  return (
    <div className="chart-pair">
      <BandChart
        title={t.speed.title}
        subtitle={format.join(scope, t.speed.about)}
        quantity={t.speed.quantity}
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
        title={t.accel.title}
        subtitle={format.join(scope, t.accel.about)}
        quantity={t.accel.quantity}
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
  const words = useWords();
  const { changes: t, format } = words;
  const lines = editLines(report.edits, words);
  if (lines.length === 0) {
    return <p>{t.nothing}</p>;
  }
  return (
    <>
      <dl className="limits-used">
        {limitLines(report, words).map((line) => (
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
        {t.settings(report.protectSurface, report.limitAuxFan, report.limitCoverFan)}
        {format.gap}
        {t.marked}
      </p>
    </>
  );
}

function Warnings({ outcome }: { outcome: PlateOutcome }) {
  const { warnings: t, notice, format } = useWords();
  const { report, simWarnings } = outcome;
  const warnings = [
    ...report.warnings.map(({ code, message }) => ({ message, own: t.engine[code]?.(message, report) })),
    ...simWarnings.map(({ code, message }) => ({ message, own: t.simulator[code]?.(message, report) })),
  ];
  if (warnings.length === 0) return <p>{t.none}</p>;
  return (
    <ul className="plain-list plain-list--warnings">
      {warnings.map(({ message, own }, i) => (
        <li key={i}>
          <WarningIcon size={16} />
          <span>
            <span className="sr-only">{format.before(notice.warning)} </span>
            {own ?? <span lang="en">{message}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Every place where the print changes level, for reading the clock times against the layers. */
function Switches({ report }: { report: HushReport }) {
  const { switches: t, levels, format } = useWords();
  const { switches, startAt, utcOffsetMinutes: offset } = report;
  return (
    <details className="disclosure">
      <summary>{t.title(switches.length)}</summary>
      <div className="table-scroll">
        <table className="data-table">
          <caption className="sr-only">{t.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{t.clock}</th>
              <th scope="col" className="num">
                {t.layer}
              </th>
              <th scope="col" className="num">
                {t.height}
              </th>
              <th scope="col">{t.change}</th>
            </tr>
          </thead>
          <tbody>
            {switches.map((s) => (
              <tr key={s.layer}>
                <th scope="row" className="num">
                  {format.clockWithDay(s.atClock, startAt, offset)}
                </th>
                <td className="num">{s.layer + 1}</td>
                <td className="num">{format.decimal(s.z, 2)} mm</td>
                <td>{t.fromTo(levelNameIn(levels, s.from), levelNameIn(levels, s.to))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">{t.note(MARGIN_MINUTES)}</p>
    </details>
  );
}

/** A page this computer serves to itself is not there for a phone. */
const PHONE_CAN_OPEN = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || import.meta.env.DEV;

/** Copies a link and says so. */
function CopyLink({ link }: { link: string }) {
  const { copy: t } = useWords();
  const [copyState, copy] = useCopy();
  return (
    <div className="result__actions">
      <button type="button" className="button button--small" onClick={() => copy(link)}>
        <CopyIcon size={16} /> {t.link}
      </button>
      <span role="status" className="muted small">
        {copyState === 'copied' ? t.linkCopied : copyState === 'failed' ? t.blocked : ''}
      </span>
    </div>
  );
}

function FollowHandOff({ link }: { link: string }) {
  const { follow: t } = useWords();
  return (
    <section className="panel handoff" aria-labelledby="follow-title">
      <div className="handoff__text">
        <h3 id="follow-title">{t.title}</h3>
        <p>{t.about}</p>
        <p className="handoff__link">
          <a href={link}>{link}</a>
        </p>
        <CopyLink link={link} />
        <p className="muted small">{t.note}</p>
      </div>
      <div className="handoff__code">
        <QrCode text={link} label={t.code} />
      </div>
    </section>
  );
}

/** Takes the schedule of the print to the phone by the bed. */
function NightHandOff({ encodedPlan }: { encodedPlan: string }) {
  const { night: t } = useWords();
  const link = nightLink(location.href, encodedPlan);
  return (
    <details className="panel hm-handoff">
      <summary>{t.title}</summary>
      <div className="handoff">
        <div className="handoff__text">
          <p>{t.about}</p>
          <CopyLink link={link} />
        </div>
        <div className="handoff__code">
          <QrCode text={link} label={t.code} />
        </div>
      </div>
    </details>
  );
}

function MeterHandOff({ outcome }: { outcome: PlateOutcome }) {
  const words = useWords();
  const { meter: t, levels } = words;
  const { report } = outcome;
  const blocks = report.abBlocks ?? [];
  const link = meterLink(location.href, outcome.meterPlan);
  const quiet = blocks.filter((block) => block.quiet).length;
  return (
    <section className="panel handoff" aria-labelledby="handoff-title">
      <div className="handoff__text">
        <h3 id="handoff-title">{t.title}</h3>
        <ol className="print-steps">
          <li>{t.open}</li>
          <li>{t.tap}</li>
          <li>{t.leave}</li>
        </ol>
        <p className="handoff__link">
          <a href={link}>{link}</a>
        </p>
        <CopyLink link={link} />
        <p className="muted small">{t.note}</p>
        <details className="disclosure">
          <summary>{t.plan(blocks.length - quiet, quiet, quietLevelLabel(report, words))}</summary>
          <div className="table-scroll">
            <table className="data-table">
              <caption className="sr-only">{t.caption}</caption>
              <thead>
                <tr>
                  <th scope="col" className="num">
                    {t.block}
                  </th>
                  <th scope="col">{t.mode}</th>
                  <th scope="col" className="num">
                    {t.starts}
                  </th>
                  <th scope="col" className="num">
                    {t.lasts}
                  </th>
                  <th scope="col" className="num">
                    {t.layers}
                  </th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((block) => (
                  <tr key={block.index}>
                    <td className="num">{block.index + 1}</td>
                    <td>
                      <span className={`legend__swatch level-fill--${levelKey(block.level)}`} aria-hidden="true" /> {levelNameIn(levels, block.level)}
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
            <p className="muted small">{t.times}</p>
          </div>
        </details>
      </div>
      <div className="handoff__code">
        <QrCode text={link} label={t.code} />
      </div>
    </section>
  );
}
