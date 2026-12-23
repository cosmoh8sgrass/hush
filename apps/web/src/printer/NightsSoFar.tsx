import { useCallback, useEffect, useRef, useState } from 'react';
import { downloadPrint, formatSchedule, nightsBy, nightsSoFar, parseSchedule, scheduleWords, usesOwn, type NightPrint, type Nights, type QuietBy } from '@u1-hush/printer';
import { readQuietHours, windowsOf } from '@u1-hush/core';
import { runHush } from '../engine';
import { formatClock, formatDay, formatDuration, runtimeUtcOffset } from '../lib/format';
import { usePrinter } from './usePrinter';

/** For a printer without night hours of its own. */
const USUAL = '22:00-07:00';
const DAYS = 30;
/** Rows of the list before "Show all". */
const FEW = 5;
/** Off by this many minutes, the printer's clock puts prints into the wrong hours. */
const CLOCK_OFF = 10;

const KINDS: readonly { quiet: QuietBy; name: string; row: string }[] = [
  { quiet: 'file', name: 'Quiet file from Hush', row: 'Quiet file from Hush' },
  { quiet: 'hours', name: 'Night hours were set', row: 'Night hours were set' },
  { quiet: 'name', name: 'Perhaps a quiet file', row: 'Perhaps: its name says so' },
  { quiet: 'unknown', name: 'Nothing says it was quiet', row: 'Nothing says it was quiet' },
];

const prints = (count: number): string => (count === 1 ? '1 print' : `${count} prints`);
const ended = ({ status }: NightPrint): string => (status === 'completed' ? '' : status === 'in_progress' ? ', still running' : status === 'cancelled' ? ', cancelled' : ', did not finish');

/** "Mon 21 Dec, 22:10" */
const started = (at: number): string => `${formatDay(at, runtimeUtcOffset(at))}, ${formatClock(at, runtimeUtcOffset(at))}`;

/** The hours of every kind as one bar. The list below it says the same in words. */
function Bar({ ran }: { ran: readonly NightPrint[] }) {
  return (
    <div className="nights__bar" aria-hidden="true">
      {KINDS.map(({ quiet }) => {
        const { seconds } = nightsBy(ran, quiet);
        return seconds === 0 ? null : <i key={quiet} className={`nights__mark nights__mark--${quiet}`} style={{ flexGrow: seconds }} />;
      })}
    </div>
  );
}

type Work = { state: 'busy'; step: string } | { state: 'done'; text: string };

/** What a quiet file would have made of the newest print that nothing says was quiet. */
function Example({ base, nights }: { base: string; nights: Nights }) {
  const [work, setWork] = useState<Work | null>(null);
  const stop = useRef(new AbortController());
  useEffect(() => {
    const mine = new AbortController();
    stop.current = mine;
    return () => mine.abort();
  }, []);
  const { hours } = nights;
  const last = nights.prints.find(({ quiet, there, status, path }) => quiet === 'unknown' && there && status === 'completed' && !path.startsWith('.udisk/'));
  if (last === undefined || hours === null || usesOwn(hours)) return null;
  const workOut = async (): Promise<void> => {
    if (work?.state === 'busy') return;
    const { signal } = stop.current;
    try {
      setWork({ state: 'busy', step: 'Fetching it from the printer' });
      const bytes = await downloadPrint(base, last.path, (share) => setWork({ state: 'busy', step: `Fetching it from the printer, ${Math.round(share * 100)} %` }), signal);
      setWork({ state: 'busy', step: 'Working it out, here in the browser' });
      const run = await runHush(new File([bytes], last.name), {
        level: 'night',
        quietHours: windowsOf(readQuietHours(formatSchedule(hours))),
        startAt: last.start,
        utcOffsetMinutes: runtimeUtcOffset(last.start),
      }, signal);
      const report = run.plates[0]?.report;
      if (!report) throw new Error('There is no print in that file.');
      const done = last.start + report.after.time * 1000;
      setWork({
        state: 'done',
        text:
          Math.abs(report.timeAddedSeconds) < 60
            ? `As a quiet file for these hours, ${last.name} would have taken as long as it did.`
            : `As a quiet file for these hours, ${last.name} would have taken ${formatDuration(report.after.time)} instead of ${formatDuration(report.before.time)}, and been done at ${formatClock(done, runtimeUtcOffset(done))}. That is Hush's prediction.`,
      });
    } catch (error) {
      if (!signal.aborted) setWork({ state: 'done', text: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    <div className="nights__example" role="status">
      {work?.state === 'done' ? (
        <p>{work.text}</p>
      ) : (
        <>
          <button type="button" className="button button--small" aria-disabled={work !== null} onClick={() => void workOut()}>
            What would quiet have cost {last.name}?
          </button>
          {work === null ? null : <p className="muted small">{work.step}</p>}
        </>
      )}
    </div>
  );
}

function Answer({ base, nights }: { base: string; nights: Nights }) {
  const [all, setAll] = useState(false);
  const { prints: ran, hours, ofPrinter, setSince, recordFrom, clockAhead, others, cut } = nights;
  if (hours === null) return null;
  const total = ran.reduce((sum, { nightSeconds }) => sum + nightSeconds, 0);
  const loud = nightsBy(ran, 'unknown').count;
  return (
    <>
      <p className="nights__sum">
        {ran.length === 0 ? (
          <strong>No print ran in quiet hours in the last {DAYS} days.</strong>
        ) : (
          <>
            <strong>{formatDuration(total)}</strong> of quiet hours had a print in them, in the last {DAYS} days.
          </>
        )}{' '}
        <span className="muted">
          {ran.length === 0 ? '' : `${prints(ran.length)}. `}
          {others === 0 ? '' : `${prints(others)} ran only at other times.`}
        </span>
      </p>
      {ran.length === 0 ? null : (
        <>
          <Bar ran={ran} />
          <ul className="nights__kinds">
            {KINDS.map(({ quiet, name }) => {
              const { count, seconds } = nightsBy(ran, quiet);
              return count === 0 ? null : (
                <li key={quiet}>
                  <i className={`nights__mark nights__mark--${quiet}`} aria-hidden="true" />
                  <span>
                    {name}
                    {quiet === 'hours' && setSince !== null ? <span className="muted small"> since {started(setSince)}</span> : null}
                    {quiet === 'name' ? <span className="muted small"> named like one, but the file is gone or was replaced</span> : null}
                  </span>
                  <strong>
                    {prints(count)}, {formatDuration(seconds)}
                  </strong>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="muted small">
        Counted: {scheduleWords(hours)}
        {ofPrinter ? ", the printer's night hours." : '. The printer has no night hours of its own.'}
        {recordFrom === null ? '' : ` Its record begins on ${formatDay(recordFrom, runtimeUtcOffset(recordFrom))}.`}
        {ran.length === 0 ? '' : ' It does not note whether quiet mode was on, so a print you switched by hand is not told apart, nor a night on which you switched it off.'}
      </p>
      {cut === 0 ? null : (
        <p className="muted small">
          {prints(cut)} {cut === 1 ? 'was' : 'were'} cut off, as by a power cut. The record does not say when, so {cut === 1 ? 'it is' : 'they are'} in none of these numbers.
        </p>
      )}
      {Math.abs(clockAhead) < CLOCK_OFF ? null : (
        <p className="nights__clock">
          The printer's clock is {formatDuration(Math.abs(clockAhead) * 60)} {clockAhead > 0 ? 'ahead of' : 'behind'} this computer's. The record goes by it, so prints may be counted in the wrong hours.
        </p>
      )}
      <p>
        {ofPrinter
          ? 'Tonight the printer goes quiet by itself in these hours, whatever you print.'
          : loud === 0
            ? 'Nothing makes the printer quiet by itself tonight. Set your night hours above, and every print in them runs quiet.'
            : `Nothing makes the printer quiet by itself tonight. With night hours set above, ${loud === 1 ? 'that print' : `those ${loud} prints`} would have run quiet.`}
      </p>
      <Example base={base} nights={nights} />
      {ran.length === 0 ? null : (
        <ul className="nights__list" aria-label="Prints in quiet hours">
          {(all ? ran : ran.slice(0, FEW)).map((print) => (
            <li key={`${print.start}`}>
              <i className={`nights__mark nights__mark--${print.quiet}`} aria-hidden="true" />
              <div>
                <p>
                  <strong>{print.name}</strong>
                </p>
                <p className="muted small">
                  {started(print.start)}
                  {ended(print)}. {KINDS.find(({ quiet }) => quiet === print.quiet)?.row}
                </p>
              </div>
              <span>{formatDuration(print.nightSeconds)}</span>
            </li>
          ))}
        </ul>
      )}
      {all || ran.length <= FEW ? null : (
        <button type="button" className="button button--quiet" onClick={() => setAll(true)}>
          Show all {ran.length}
        </button>
      )}
    </>
  );
}

function Reader({ base }: { base: string }) {
  const [nights, setNights] = useState<Nights | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const read = useCallback(
    (): Promise<void> =>
      nightsSoFar(base, { usual: parseSchedule(USUAL), days: DAYS }).then(
        (got) => {
          setNights(got);
          setTrouble(null);
        },
        (error: unknown) => setTrouble(error instanceof Error ? error.message : String(error)),
      ),
    [base],
  );
  useEffect(() => void read(), [read]);
  return (
    <div className="nights">
      {nights === null ? null : <Answer base={base} nights={nights} />}
      {trouble === null ? null : (
        <p className="print-file__failed small" role="alert">
          {trouble}
        </p>
      )}
      {nights === null && trouble === null ? <p className="muted">Reading the printer's record.</p> : null}
      <button type="button" className="button button--quiet" onClick={() => void read()}>
        Look again
      </button>
    </div>
  );
}

/** Local mode: which prints ran in quiet hours, out of the printer's own record. It only reads. */
export function NightsSoFar() {
  const { connection } = usePrinter();
  if (connection.status !== 'ok') return <p className="muted">Connect to the printer above and its record appears here.</p>;
  return <Reader key={connection.base} base={connection.base} />;
}
