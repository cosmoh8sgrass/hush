import { LEVELS } from '@u1-hush/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckIcon, ErrorIcon } from '../components/icons';
import type { QuietLevelId } from '../engine/types';
import { EVIDENCE } from '../lib/evidence';
import { formatNumber } from '../lib/format';
import { LEVEL_LOOK, QUIET_LEVELS } from '../lib/levels';
import { fetchSample, SAMPLE_PRINTS } from '../pages/tool/samples';
import { MovePlot } from './MovePlot';
import { useCheck, type Findings } from './useCheck';

const [FOUR, ONE] = SAMPLE_PRINTS as [(typeof SAMPLE_PRINTS)[number], (typeof SAMPLE_PRINTS)[number]];
const SAMPLES = [
  { sample: ONE, name: 'One colour' },
  { sample: FOUR, name: 'Four colours' },
];

const seconds = (value: number): string => `${value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

interface Shown {
  sliced: number;
  quiet: number;
}

/** The first thing on the page: the visitor's own browser counts every move of a print, before and after. */
export function LiveCheck() {
  const { findings, check, breakOne } = useCheck();
  const [level, setLevel] = useState<QuietLevelId>('night');
  const [file, setFile] = useState<File | null>(null);
  const [sample, setSample] = useState<string>(ONE.fileName);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>({ sliced: 0, quiet: 0 });
  const picker = useRef<HTMLInputElement | null>(null);

  // A print of this project's own, until the visitor picks another.
  useEffect(() => {
    if (sample === '') return;
    const leaving = new AbortController();
    setProblem(null);
    fetchSample(SAMPLES.find((s) => s.sample.fileName === sample)!.sample, leaving.signal).then(setFile, (error: unknown) => {
      if (!leaving.signal.aborted) setProblem(error instanceof Error ? error.message : String(error));
    });
    return () => leaving.abort();
  }, [sample]);

  const run = useCallback(() => {
    if (!file) return;
    setShown({ sliced: 0, quiet: 0 });
    check(file, level);
  }, [file, level, check]);
  useEffect(run, [run]);

  const { sliced, quiet } = findings ?? {};
  // The quiet file comes down only after the sliced one has been seen.
  const fallen = shown.sliced === 1 ? (quiet?.count ?? null) : null;
  const failed = problem ?? findings?.failed?.message ?? null;
  const spoiled = quiet?.spoiled ?? null;
  const finished = findings?.done !== undefined && shown.quiet === 1;

  return (
    <div className="live on-night">
      <div className="live__choices">
        <fieldset className="segments">
          <legend className="sr-only">Print to check</legend>
          {SAMPLES.map((s) => (
            <label key={s.sample.fileName}>
              <input className="sr-only" type="radio" name="proof-print" checked={sample === s.sample.fileName} onChange={() => setSample(s.sample.fileName)} />
              <span>{s.name}</span>
            </label>
          ))}
          <label>
            <input
              className="sr-only"
              type="radio"
              name="proof-print"
              checked={sample === ''}
              onClick={() => picker.current?.click()}
              onChange={() => {}}
            />
            <span>{sample === '' ? 'Another file' : 'Your own file'}</span>
          </label>
        </fieldset>
        <input
          ref={picker}
          type="file"
          accept=".gcode,.3mf"
          hidden
          aria-label="Your own sliced file"
          onChange={(event) => {
            const picked = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!picked) return;
            setProblem(null);
            setSample('');
            setFile(picked);
          }}
        />
        <fieldset className="segments">
          <legend className="sr-only">Level</legend>
          {QUIET_LEVELS.map((id) => (
            <label key={id}>
              <input className="sr-only" type="radio" name="proof-level" checked={level === id} onChange={() => setLevel(id)} />
              <span>{LEVEL_LOOK[id].name}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <div className="live__plots">
        <MovePlot title="As sliced" count={sliced?.count ?? null} limits={LEVELS[level]} onDrawn={(share) => setShown((now) => ({ ...now, sliced: share }))} />
        <MovePlot title={`At ${LEVEL_LOOK[level].name}`} count={fallen} from={sliced?.count ?? null} limits={LEVELS[level]} onDrawn={(share) => setShown((now) => ({ ...now, quiet: share }))} />
      </div>
      <p className="moves__legend">
        <span>
          <i className="moves__dot moves__dot--over" /> Over a limit, of speed or of acceleration
        </span>
        <span>
          <i className="moves__dot moves__dot--within" /> Within all of them
        </span>
        {(sliced?.count.unjudged ?? 0) > 0 ? (
          <span>
            <i className="moves__dot moves__dot--unjudged" /> The printer's own purge, which no file can slow
          </span>
        ) : null}
      </p>

      {failed ? (
        <p className="live__failed" role="alert">
          <ErrorIcon size={20} /> {failed}
        </p>
      ) : (
        <Results findings={findings} shown={shown} />
      )}

      <div className="live__actions">
        {spoiled ? (
          <button type="button" className="button button--light" onClick={run}>
            Put the line back
          </button>
        ) : (
          <button type="button" className="button button--light" disabled={!finished} onClick={breakOne}>
            Break one line on purpose
          </button>
        )}
        <p role="status">
          {failed || !finished ? (
            failed ? null : 'Checking…'
          ) : spoiled ? (
            <>
              Line {formatNumber(spoiled.line)} has its sliced speed back: <code>{spoiled.now.split(' ; ')[0]}</code>. The check caught{' '}
              {quiet!.count.over === 1 ? 'that one move' : `${formatNumber(quiet!.count.over)} moves`} among {formatNumber(quiet!.count.speeds.length)}.
            </>
          ) : (
            <>Would this page notice a fault? Put one sliced speed back into the quiet file and see.</>
          )}
        </p>
      </div>

      {failed ? null : <Firmware findings={findings} file={sample} />}
    </div>
  );
}

function Results({ findings, shown }: { findings: Findings | null; shown: Shown }) {
  const { sliced, quiet, compared, undone } = findings ?? {};
  const seenSliced = sliced ? Math.round(sliced.count.speeds.length * shown.sliced) : 0;
  const seenQuiet = quiet ? Math.round(quiet.count.speeds.length * shown.quiet) : 0;
  const after = shown.quiet === 1;
  return (
    <dl className="figures live__figures">
      <div>
        <dd className="is-over">{sliced ? formatNumber(sliced.count.over * shown.sliced) : '0'}</dd>
        <dt>of {formatNumber(seenSliced)} moves over a limit, as sliced</dt>
      </div>
      <div>
        <dd className={quiet && quiet.count.over > 0 && after ? 'is-over' : ''}>{quiet && after ? formatNumber(quiet.count.over) : '0'}</dd>
        <dt>of {formatNumber(seenQuiet)} moves over a limit, made quiet</dt>
      </div>
      <div>
        <dd className={compared && after && compared.brokenCount > 0 ? 'is-over' : ''}>{compared && after ? formatNumber(compared.brokenCount) : '0'}</dd>
        <dt>
          of {formatNumber(compared && after ? compared.lines : 0)} lines changed in a way they may not be.{' '}
          {compared && after ? `${formatNumber(compared.changed)} have a lower speed, limit or fan, or a new time; ${formatNumber(compared.added)} were added.` : null}
        </dt>
      </div>
      <div>
        <dd>
          {undone && after ? formatNumber(undone.same) : '0'}
        </dd>
        <dt>of {formatNumber(undone && after ? undone.bytes : 0)} bytes the same as the sliced file, once the change is undone</dt>
      </div>
    </dl>
  );
}

/** The same count, by the program Hush is judged with. */
function Firmware({ findings, file }: { findings: Findings | null; file: string }) {
  const known = EVIDENCE.whole.find((row) => row.input === file && row.level === findings?.level);
  const { sliced, quiet, opened } = findings ?? {};
  if (!known) {
    return (
      <div className="live__firmware">
        <h3>Hush counted this itself</h3>
        <p>
          {opened && opened.plates > 1 ? `It checked plate 1 of ${opened.plates}. ` : ''}Snapmaker's firmware has not seen your file, because the file has not left this computer. With Docker you can show it to the
          firmware yourself: <code>verify/verify.sh your-print.gcode</code>
        </p>
      </div>
    );
  }
  const rows = [
    { what: 'Moves', here: sliced && formatNumber(sliced.count.speeds.length), there: formatNumber(known.moves) },
    { what: 'Over a limit, as sliced', here: sliced && formatNumber(sliced.count.over), there: formatNumber(known.overAsSliced) },
    { what: 'Over a limit, made quiet', here: quiet && formatNumber(quiet.count.over), there: formatNumber(known.overQuiet) },
    { what: 'Print time as sliced', here: sliced && seconds(sliced.count.seconds), there: seconds(known.slicedSeconds) },
    { what: 'Print time made quiet', here: quiet && seconds(quiet.count.seconds), there: seconds(known.quietSeconds) },
  ];
  return (
    <div className="live__firmware">
      <div>
        <h3>Hush counted this itself. So did Snapmaker's firmware.</h3>
        <p>
          A tool that checks its own work proves little. The second column is the same print in the U1's own firmware code, run on a PC, with every move it planned counted by a script that uses nothing from Hush.
        </p>
        <p className="live__small">Times are motion from the first layer to the end; heating is not counted.</p>
      </div>
      <table className="data-table live__table">
        <caption className="sr-only">The same print, counted by this page and by Snapmaker's firmware</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">What was counted</span>
            </th>
            <th scope="col" className="num">
              This page, now
            </th>
            <th scope="col" className="num">
              Snapmaker's firmware
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.what}>
              <th scope="row">{row.what}</th>
              <td className="num">
                {row.here ?? '…'} {row.here === row.there ? <CheckIcon size={16} className="live__same" /> : null}
                {row.here === row.there ? <span className="sr-only">, the same</span> : null}
              </td>
              <td className="num">{row.there}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
