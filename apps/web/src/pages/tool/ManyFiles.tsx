import { useEffect, useMemo, useRef, useState } from 'react';
import { BellIcon, CheckIcon, DownloadIcon, WarningIcon } from '../../components/icons';
import { Notice } from '../../components/Notice';
import { saveBlob } from '../../lib/download';
import { canUseFolders, pickFolder, writeInto } from '../../lib/folder';
import { formatDuration, formatNumber } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { levelKey, levelName } from '../../lib/levels';
import { canAskToTell } from '../../lib/notify';
import { Landscape } from '../../scene/Landscape';
import { joltsOf, OWN_LIMITS } from '@u1-hush/core';
import { buildOptions, levelOf, waits, type FormState } from './form';
import { Extras, LevelPicker, type Patch } from './Options';
import { Queue } from './Queue';
import { TimingFields } from './Timing';
import { useMany, type Many, type Row } from './useMany';
import { waitingRun, type EngineOptions, type HushRun } from '../../engine';

const HILLS = { horizon: 0.86, front: 1.02, tall: [0.1, 0.24] } as const;
const BETWEEN_DOWNLOADS_MS = 400;

interface ManyFilesProps {
  many: Many;
  form: FormState;
  patch: Patch;
  onClose: () => void;
}

interface Totals {
  before: number;
  after: number;
  joltsBefore: number;
  joltsAfter: number;
}

/** All plates of a file, one after the other. */
function totalsOf(run: HushRun): Totals {
  const totals: Totals = { before: 0, after: 0, joltsBefore: 0, joltsAfter: 0 };
  for (const { report } of run.plates) {
    const jolts = joltsOf(report);
    totals.before += report.before.time;
    totals.after += report.after.time;
    totals.joltsBefore += jolts.before;
    totals.joltsAfter += jolts.after;
  }
  return totals;
}

const plural = (count: number, one: string, many: string): string => `${formatNumber(count)} ${count === 1 ? one : many}`;

/** Several files with one set of settings. In a watched folder they are made as the slicer writes them. */
export function ManyFiles({ many, form, patch, onClose }: ManyFilesProps) {
  const now = useNow(30_000);
  const folder = 'folder' in many ? many.folder : null;
  const built = useMemo(() => buildOptions(form, now), [form, now]);
  const complete = useRef<EngineOptions>({ level: levelOf(form), startAt: now });
  if (built.ok) complete.current = built.options;
  const options = complete.current;
  /** With the wait in it when the printer is to wait, counted from this moment. A start that has passed is now. */
  const give = async (run: HushRun): Promise<HushRun> => {
    const seconds = ((options.startAt ?? 0) - Date.now()) / 1000;
    return waits(form) && seconds > 0 ? waitingRun(run, seconds) : run;
  };
  const [starts, setStarts] = useState<ReadonlyMap<string, number> | null>(null);
  // Other settings make another order.
  const asked = JSON.stringify({ ...options, startAt: null });
  useEffect(() => setStarts(null), [asked]);
  const { rows, working, earlier, takeEarlier, problem } = useMany(many, options, form.startMode === 'now', starts, give);
  const [asking, setAsking] = useState(canAskToTell);
  const [saving, setSaving] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const made = rows.filter((row): row is Row & { run: HushRun } => row.run !== null);
  const added = made.reduce((sum, { run }) => sum + totalsOf(run).after - totalsOf(run).before, 0);
  const name = form.level === OWN_LIMITS ? 'your own limits' : `${levelName(form.level)} mode`;
  const at = rows.findIndex((row) => row.key === working) + 1;

  const saveAll = async (): Promise<void> => {
    try {
      const target = canUseFolders() ? await pickFolder() : null;
      if (canUseFolders() && !target) return;
      const order = starts && [...starts.keys()];
      for (const { key, run: finished } of made) {
        // A file for a start of its own is not one that waits.
        const run = order ? finished : await give(finished);
        const place = order ? order.indexOf(key) + 1 : 0;
        const name = place > 0 ? `${place}_${run.fileName}` : run.fileName;
        if (target) await writeInto(target, name, run.output);
        else {
          saveBlob(run.output, name);
          await new Promise((resolve) => setTimeout(resolve, BETWEEN_DOWNLOADS_MS));
        }
      }
      setSaving(target ? `Saved in ${target.name}.` : 'Saved.');
    } catch (error) {
      setSaving(`Not everything could be saved: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const saveOne = (finished: HushRun): void =>
    void give(finished).then(
      (run) => saveBlob(run.output, run.fileName),
      (error: unknown) => setSaving(`${finished.fileName} could not be saved: ${error instanceof Error ? error.message : String(error)}`),
    );

  return (
    <section className="tool">
      <header className="tonight on-night">
        <Landscape level={form.level === OWN_LIMITS ? form.own.base : form.level} sky="deep" hills={7} lie={HILLS} />
        <div className="wrap tonight__inner">
          <div className="tonight__head">
            <div className="tonight__answer">
              <h1 ref={heading} tabIndex={-1}>
                <span>{folder ? `Watching ${folder.name},` : `${plural(rows.length, 'file', 'files')} in ${name},`}</span>{' '}
                <span>
                  {working !== null ? `making ${folder ? 'one now' : `number ${at}`}.` : folder ? (made.length === 0 ? 'nothing new yet.' : `${plural(made.length, 'quiet file', 'quiet files')} made.`) : made.length === rows.length ? 'all ready.' : `${formatNumber(made.length)} ready.`}
                </span>
              </h1>
              <p className="lede">
                {folder
                  ? `Export from your slicer into this folder and a quiet copy in ${name} appears next to the file. It works while this page is open.`
                  : made.length > 0
                    ? `${formatDuration(Math.abs(added))} ${added < 0 ? 'less' : 'more'} than as sliced, all together.`
                    : 'Each is planned move by move, one after the other.'}
              </p>
            </div>
            <div className="tonight__get">
              {folder ? null : (
                <button type="button" className="button button--light button--large" disabled={made.length === 0 || working !== null} onClick={() => void saveAll()}>
                  <DownloadIcon size={18} /> Save all
                </button>
              )}
              <button type="button" className="button button--glass" onClick={onClose}>
                {folder ? 'Stop watching' : 'Other files'}
              </button>
              {folder && asking ? (
                <button type="button" className="button button--glass" onClick={() => void Notification.requestPermission().then(() => setAsking(false))}>
                  <BellIcon size={18} /> Tell me when one is ready
                </button>
              ) : null}
              <p className="tonight__file" role="status">
                {saving}
              </p>
            </div>
          </div>

          <TimingFields form={form} patch={patch} options={options} now={now}>
            {options.quietHours ? <p className="timing__note">{form.startMode === 'now' ? (folder ? 'Quiet hours are placed as if a print starts when it is exported.' : 'Quiet hours are placed as if each print starts now.') : 'Quiet hours are placed as if each print starts at that time.'}</p> : null}
          </TimingFields>
          {built.ok ? null : (
            <Notice tone="error" title="One thing is missing" live>
              {built.errors.join(' ')}
            </Notice>
          )}
          {problem ? (
            <Notice tone="error" title="The folder cannot be read.">
              {problem}
            </Notice>
          ) : null}
        </div>
      </header>

      <div className="wrap tool__body">
        <section className="step" aria-labelledby="step-files">
          <h2 id="step-files">Your files</h2>
          {rows.length > 0 ? (
            <div className="table-scroll">
              <table className="data-table many">
                <caption className="sr-only">Your files, with how long each takes as sliced and quiet</caption>
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col" className="num">
                      As sliced
                    </th>
                    <th scope="col" className="num">
                      Quiet
                    </th>
                    <th scope="col" className="num">
                      Jolts
                    </th>
                    <th scope="col">
                      <span className="sr-only">Quiet file</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <FileRow key={row.key} row={row} working={row.key === working} inFolder={folder !== null} onSave={saveOne} />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">Nothing has been exported since you started watching.</p>
          )}
          {earlier.length > 0 ? (
            <p>
              {plural(earlier.length, 'print file was', 'print files were')} there before.{' '}
              <button type="button" className="link-button" onClick={takeEarlier}>
                Make {earlier.length === 1 ? 'that one' : 'those'} quiet too
              </button>
            </p>
          ) : null}
        </section>
        {!folder && options.quietHours && options.finishBy === undefined && made.length > 1 && made.length === rows.length ? (
          <section className="step" aria-labelledby="step-order">
            <h2 id="step-order">Which one first</h2>
            <Queue rows={rows} options={options} swatch={levelKey(form.level)} starts={starts} onStarts={setStarts} />
          </section>
        ) : null}
        <section className="step" aria-labelledby="step-level">
          <h2 id="step-level">How quiet</h2>
          <LevelPicker form={form} patch={patch} costs={null} />
          {folder ? <p className="muted small">Changes count from the next file on. Files made before stay as they are.</p> : null}
        </section>
        <section className="step" aria-labelledby="step-extras">
          <h2 id="step-extras">Fine-tune</h2>
          <Extras form={form} patch={patch} now={now} />
        </section>
      </div>
    </section>
  );
}

function FileRow({ row, working, inFolder, onSave }: { row: Row; working: boolean; inFolder: boolean; onSave: (run: HushRun) => void }) {
  const { run, problem, file } = row;
  const totals = run ? totalsOf(run) : null;
  return (
    <tr className={working ? 'many__working' : undefined}>
      <th scope="row">
        <span className="many__name">{file.name}</span>
        {problem ? (
          <span className="many__problem">
            <WarningIcon size={16} /> {problem}
          </span>
        ) : null}
      </th>
      <td className="num" data-label="As sliced">
        {totals ? formatDuration(totals.before) : ''}
      </td>
      <td className="num" data-label="Quiet">
        {totals ? formatDuration(totals.after) : ''}
      </td>
      <td className="num" data-label="Jolts">
        {totals ? `${formatNumber(totals.joltsBefore)} → ${formatNumber(totals.joltsAfter)}` : ''}
      </td>
      <td className="many__get">
        {working ? (
          'Making it'
        ) : run && inFolder ? (
          <>
            <CheckIcon size={16} /> Saved
          </>
        ) : run ? (
          <button type="button" className="button button--small" onClick={() => onSave(run)}>
            <DownloadIcon size={16} /> Save
          </button>
        ) : problem ? null : (
          'Waiting'
        )}
      </td>
    </tr>
  );
}
