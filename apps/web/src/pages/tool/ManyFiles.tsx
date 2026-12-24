import { useEffect, useMemo, useRef, useState } from 'react';
import { BellIcon, CheckIcon, DownloadIcon, WarningIcon } from '../../components/icons';
import { Notice } from '../../components/Notice';
import { saveBlob } from '../../lib/download';
import { canUseFolders, pickFolder, writeInto } from '../../lib/folder';
import { ErrorText } from '../../i18n/ErrorText';
import { useWords } from '../../i18n/tool';
import { useNow } from '../../lib/hooks';
import { levelKey, levelName } from '../../lib/levels';
import { canAskToTell } from '../../lib/notify';
import { Landscape } from '../../scene/Landscape';
import { joltsOf, OWN_LIMITS } from '@u1-hush/core';
import { buildOptions, levelOf, waits, type FormState } from './form';
import { Extras, LevelPicker, type Patch } from './Options';
import { Queue } from './Queue';
import { TimingFields } from './Timing';
import { printFiles, type PrintFile } from './printFile';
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

/** One after the other, because a browser drops downloads that start at the same moment. */
async function download(files: PrintFile[]): Promise<void> {
  for (const { name, content } of files) {
    saveBlob(content, name);
    await new Promise((resolve) => setTimeout(resolve, BETWEEN_DOWNLOADS_MS));
  }
}

/** Several files with one set of settings. In a watched folder they are made as the slicer writes them. */
export function ManyFiles({ many, form, patch, onClose }: ManyFilesProps) {
  const words = useWords();
  const { many: t, open, format } = words;
  const now = useNow(30_000);
  const folder = 'folder' in many ? many.folder : null;
  const built = useMemo(() => buildOptions(form, now, words), [form, now, words]);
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
  const [saving, setSaving] = useState<{ said: string; error?: unknown } | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const made = rows.filter((row): row is Row & { run: HushRun } => row.run !== null);
  const added = made.reduce((sum, { run }) => sum + totalsOf(run).after - totalsOf(run).before, 0);
  const level = form.level === OWN_LIMITS ? null : levelName(form.level);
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
        const files = printFiles(run).map(({ name, content }) => ({ name: place > 0 ? `${place}_${name}` : name, content }));
        if (!target) await download(files);
        else for (const { name, content } of files) await writeInto(target, name, content);
      }
      setSaving({ said: target ? t.savedIn(target.name) : t.saved });
    } catch (error) {
      setSaving({ said: t.notAllSaved, error });
    }
  };

  const saveOne = (finished: HushRun): void =>
    void give(finished)
      .then((run) => download(printFiles(run)))
      .catch((error: unknown) => setSaving({ said: t.notSaved(finished.fileName), error }));

  return (
    <section className="tool">
      <header className="tonight on-night">
        <Landscape level={form.level === OWN_LIMITS ? form.own.base : form.level} sky="deep" hills={7} lie={HILLS} />
        <div className="wrap tonight__inner">
          <div className="tonight__head">
            <div className="tonight__answer">
              <h1 ref={heading} tabIndex={-1}>
                <span>{folder ? t.watching(folder.name) : t.files(rows.length, level)}</span>{format.gap}
                <span>
                  {working !== null ? (folder ? t.makingOne : t.makingNumber(at)) : folder ? (made.length === 0 ? t.nothingYet : t.made(made.length)) : made.length === rows.length ? t.allReady : t.ready(made.length)}
                </span>
              </h1>
              <p className="lede">
                {folder ? t.folderAbout(level) : made.length > 0 ? t.total(format.duration(added), added < 0) : t.planning}
              </p>
            </div>
            <div className="tonight__get">
              {folder ? null : (
                <button type="button" className="button button--light button--large" disabled={made.length === 0 || working !== null} onClick={() => void saveAll()}>
                  <DownloadIcon size={18} /> {t.saveAll}
                </button>
              )}
              <button type="button" className="button button--glass" onClick={onClose}>
                {folder ? t.stop : t.other}
              </button>
              {folder && asking ? (
                <button type="button" className="button button--glass" onClick={() => void Notification.requestPermission().then(() => setAsking(false))}>
                  <BellIcon size={18} /> {t.tell}
                </button>
              ) : null}
              <p className="tonight__file" role="status">
                {saving?.said}
                {saving?.error === undefined ? null : (
                  <>
                    {' '}
                    <ErrorText error={saving.error} />
                  </>
                )}
              </p>
            </div>
          </div>

          <TimingFields form={form} patch={patch} options={options} now={now}>
            {options.quietHours ? <p className="timing__note">{form.startMode === 'now' ? (folder ? t.fromExport : t.fromNow) : t.fromThen}</p> : null}
          </TimingFields>
          {built.ok ? null : (
            <Notice tone="error" title={open.missing} live>
              {format.join(...built.errors)}
            </Notice>
          )}
          {problem ? (
            <Notice tone="error" title={t.unreadable}>
              <ErrorText error={problem} />
            </Notice>
          ) : null}
        </div>
      </header>

      <div className="wrap tool__body">
        <section className="step" aria-labelledby="step-files">
          <h2 id="step-files">{t.yours}</h2>
          {rows.length > 0 ? (
            <div className="table-scroll">
              <table className="data-table many">
                <caption className="sr-only">{t.caption}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t.file}</th>
                    <th scope="col" className="num">
                      {t.sliced}
                    </th>
                    <th scope="col" className="num">
                      {t.quiet}
                    </th>
                    <th scope="col" className="num">
                      {t.jolts}
                    </th>
                    <th scope="col">
                      <span className="sr-only">{t.quietFile}</span>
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
            <p className="muted">{t.nothingExported}</p>
          )}
          {earlier.length > 0 ? (
            <p>
              {t.before(earlier.length)}{format.gap}
              <button type="button" className="link-button" onClick={takeEarlier}>
                {t.makeBefore(earlier.length)}
              </button>
            </p>
          ) : null}
        </section>
        {!folder && options.quietHours && options.finishBy === undefined && made.length > 1 && made.length === rows.length ? (
          <section className="step" aria-labelledby="step-order">
            <h2 id="step-order">{t.order}</h2>
            <Queue rows={rows} options={options} swatch={levelKey(form.level)} starts={starts} onStarts={setStarts} />
          </section>
        ) : null}
        <section className="step" aria-labelledby="step-level">
          <h2 id="step-level">{open.howQuiet}</h2>
          <LevelPicker form={form} patch={patch} costs={null} />
          {folder ? <p className="muted small">{t.changesCount}</p> : null}
        </section>
        <section className="step" aria-labelledby="step-extras">
          <h2 id="step-extras">{open.fineTune}</h2>
          <Extras form={form} patch={patch} now={now} />
        </section>
      </div>
    </section>
  );
}

function FileRow({ row, working, inFolder, onSave }: { row: Row; working: boolean; inFolder: boolean; onSave: (run: HushRun) => void }) {
  const { many: t, format } = useWords();
  const { run, problem, file } = row;
  const totals = run ? totalsOf(run) : null;
  return (
    <tr className={working ? 'many__working' : undefined}>
      <th scope="row">
        <span className="many__name">{file.name}</span>
        {problem ? (
          <span className="many__problem">
            <WarningIcon size={16} /> <ErrorText error={problem} />
          </span>
        ) : null}
      </th>
      <td className="num" data-label={t.sliced}>
        {totals ? format.duration(totals.before) : ''}
      </td>
      <td className="num" data-label={t.quiet}>
        {totals ? format.duration(totals.after) : ''}
      </td>
      <td className="num" data-label={t.jolts}>
        {totals ? `${format.number(totals.joltsBefore)} → ${format.number(totals.joltsAfter)}` : ''}
      </td>
      <td className="many__get">
        {working ? (
          t.making
        ) : run && inFolder ? (
          <>
            <CheckIcon size={16} /> {t.done}
          </>
        ) : run ? (
          <button type="button" className="button button--small" onClick={() => onSave(run)}>
            <DownloadIcon size={16} /> {t.save}
          </button>
        ) : problem ? null : (
          t.waiting
        )}
      </td>
    </tr>
  );
}
