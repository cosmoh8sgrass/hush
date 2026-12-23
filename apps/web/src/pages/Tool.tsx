import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { PrintSteps } from '../components/PrintSteps';
import { DownloadIcon } from '../components/icons';
import { EngineError, isCancelled, levelsOf, waitingRun, warmUp, type EngineCode, type EngineOptions, type HushRun, type MeasureRequest, type Stage } from '../engine';
import { saveBlob } from '../lib/download';
import { PageError } from '../i18n/said';
import { ErrorText } from '../i18n/ErrorText';
import { InTheirLanguage, useWords } from '../i18n/tool';
import { plateFileName } from '../lib/format';
import { keepFolder, lastFolder, pickFolder, reopenFolder } from '../lib/folder';
import { useNow, useOnScreen } from '../lib/hooks';
import { onOpenedWith, takeShared } from '../lib/incoming';
import { QUIET_LEVELS } from '../lib/levels';
import { LOCAL_MODE } from '../printer/local';
import { SendToPrinter } from '../printer/SendToPrinter';
import { Landscape } from '../scene/Landscape';
import { answerOf, fileKey, fullSpeedStart, previewFrom, previewOf, shownDelay, type LevelPreviews } from './tool/answer';
import { OWN_LIMITS, type Preview } from '@u1-hush/core';
import { Details, PlainGcode } from './tool/Details';
import { DropZone, FileCard } from './tool/DropZone';
import { acceptsFileName, buildOptions, defaultForm, levelOf, waits, type FormState, type LevelPick } from './tool/form';
import { Extras, LevelPicker, type LevelCosts } from './tool/Options';
import { ManyFiles } from './tool/ManyFiles';
import { Reuse } from './tool/Reuse';
import { readSettings, remember, rememberedForm } from './tool/settings';
import { SlicerPresets } from './tool/SlicerPresets';
import { fetchSample, type SamplePrint } from './tool/samples';
import { Timing } from './tool/Timing';
import { useDesk, useQuietFile } from './tool/useDesk';
import type { Many } from './tool/useMany';
import { PATHS } from '../lib/route';
import '../styles/tool.css';

/** The engine's code for a file that was not sliced for a U1. It refuses those unless told to go on. */
const NOT_U1: EngineCode = 'not-u1';
/** The engine did not refuse the file; it broke. */
const STOPPED: ReadonlyArray<EngineCode | null> = [null, 'not-started', 'unreadable'];
const HILLS = { horizon: 0.86, front: 1.02, tall: [0.1, 0.24] } as const;

interface Picked {
  file: File;
  samplePrint: boolean;
}

/** Another pile starts afresh. */
const manyKey = (many: Many): string => ('files' in many ? many.files.map((file) => `${file.name}-${file.lastModified}`).join() : many.folder.name);

interface ToolPageProps {
  active: boolean;
  /** What stands after "?" in the address: settings, when a link brought the visitor here. */
  query: Record<string, string> | null;
}

export function ToolPage(props: ToolPageProps) {
  return (
    <InTheirLanguage>
      <Tool {...props} />
    </InTheirLanguage>
  );
}

function Tool({ active, query }: ToolPageProps) {
  const { page: t } = useWords();
  const [form, setForm] = useState<FormState>(() => (query && readSettings(query, Date.now())) ?? rememberedForm(Date.now()) ?? defaultForm());
  const [picked, setPicked] = useState<Picked | null>(null);
  const [many, setMany] = useState<Many | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const sampleAbort = useRef<AbortController | null>(null);

  // Settings from a link are not the owner's until they change one.
  const theirs = useRef(false);
  const patch = useCallback((change: Partial<FormState>) => {
    theirs.current = true;
    setForm((current) => ({ ...current, ...change }));
  }, []);
  useEffect(() => {
    if (theirs.current) remember(form);
  }, [form]);
  useEffect(() => {
    const linked = query && readSettings(query, Date.now());
    if (linked) setForm(linked);
  }, [query]);

  useEffect(warmUp, []);

  const selectFile = useCallback((file: File, samplePrint: boolean = false) => {
    sampleAbort.current?.abort();
    const accepted = acceptsFileName(file.name);
    setPicked(accepted ? { file, samplePrint } : null);
    setProblem(accepted ? null : new PageError((t) => t.page.notSliced(file.name)));
  }, []);

  const selectFiles = useCallback(
    (files: File[]) => {
      const accepted = files.filter((file) => acceptsFileName(file.name));
      const [first] = accepted.length > 0 ? accepted : files;
      setMany(accepted.length > 1 ? { files: accepted } : null);
      if (accepted.length > 1) setPicked(null);
      else if (first) selectFile(first);
    },
    [selectFile],
  );
  const [last, setLast] = useState<FileSystemDirectoryHandle | null>(null);
  useEffect(() => void lastFolder().then((folder) => folder && setLast(folder), () => {}), []);
  const selectFolder = useCallback((known?: FileSystemDirectoryHandle) => {
    const open = async (): Promise<void> => {
      const folder = !known ? await pickFolder() : (await reopenFolder(known)) ? known : null;
      if (!folder) return;
      setMany({ folder });
      setLast(folder);
      await keepFolder(folder);
    };
    open().catch(setProblem);
  }, []);

  useEffect(() => onOpenedWith(selectFiles), [selectFiles]);
  const shared = query !== null && 'shared' in query;
  useEffect(() => {
    if (!shared) return;
    history.replaceState(null, '', `#${PATHS.quiet}`);
    takeShared().then((files) => files.length > 0 && selectFiles(files), () => {});
  }, [shared, selectFiles]);

  const loadSample = useCallback(
    (sample: SamplePrint) => {
      const controller = new AbortController();
      sampleAbort.current?.abort();
      sampleAbort.current = controller;
      setLoadingSample(sample.fileName);
      fetchSample(sample, controller.signal)
        .then(
          (file) => selectFile(file, true),
          (error: unknown) => {
            if (!isCancelled(error)) setProblem(error);
          },
        )
        .finally(() => setLoadingSample((current) => (current === sample.fileName ? null : current)));
    },
    [selectFile],
  );

  // A file dropped anywhere on the page is taken, and a miss never makes the browser
  // navigate to the file and throw the page away.
  useEffect(() => {
    if (!active) return;
    const hasFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onOver = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const onLeave = (event: DragEvent): void => {
      if (event.relatedTarget === null) setDragging(false);
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) selectFiles(files);
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [active, selectFiles]);

  if (many) return <ManyFiles key={manyKey(many)} many={many} form={form} patch={patch} onClose={() => setMany(null)} />;
  if (picked) return <OpenFile key={`${picked.file.name}-${picked.file.lastModified}`} picked={picked} form={form} patch={patch} onReplace={() => setPicked(null)} />;
  return (
    <section className="tool">
      <PageTop title={t.title} lede={t.lede}>
        <section aria-label={t.yours} className="tool__file">
          <DropZone onFiles={selectFiles} onFolder={selectFolder} lastFolder={last} onSample={loadSample} loadingSample={loadingSample} dragging={dragging} />
          {problem ? (
            <Notice tone="error">
              <ErrorText error={problem} />
            </Notice>
          ) : null}
        </section>
      </PageTop>
      <div className="wrap tool__body">
        <section className="step" aria-labelledby="step-level">
          <h2 id="step-level">{t.levels}</h2>
          <LevelPicker form={form} patch={patch} costs={null} />
        </section>
        <SlicerPresets />
      </div>
    </section>
  );
}

interface OpenFileProps {
  picked: Picked;
  form: FormState;
  patch: (change: Partial<FormState>) => void;
  onReplace: () => void;
}

function OpenFile({ picked, form, patch, onReplace }: OpenFileProps) {
  const { file } = picked;
  const words = useWords();
  const { open: t, picker, format } = words;
  const now = useNow(30_000);
  const desk = useDesk(file);
  const { info, times, measure } = desk;
  // Set once the owner has chosen to process a file that was sliced for another printer.
  const [force, setForce] = useState(false);
  const [plateIndex, setPlateIndex] = useState(0);
  const [onlyShown, setOnlyShown] = useState(false);
  const [held, setHeld] = useState(false);
  const [wanted, setWanted] = useState(false);
  const [giving, setGiving] = useState(false);
  const [giveProblem, setGiveProblem] = useState<unknown>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const printSteps = useRef<HTMLDetailsElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const [getRef, getVisible] = useOnScreen<HTMLDivElement>();

  const plates = useMemo(() => {
    const names = info?.plates.map((plate) => plate.name) ?? [];
    const shown = names[plateIndex];
    return shown === undefined ? [] : onlyShown ? [shown] : [shown, ...names.filter((name) => name !== shown)];
  }, [info, plateIndex, onlyShown]);
  const shown = plates[0] ?? '';

  const built = useMemo(() => buildOptions(form, now, words), [form, now, words]);
  // While a time is half typed, the page goes on showing the last complete choice.
  const complete = useRef<EngineOptions>({ level: levelOf(form), startAt: now });
  if (built.ok) complete.current = built.options;
  const base = complete.current;
  const options = useMemo<EngineOptions>(() => (force ? { ...base, force } : base), [base, force]);
  const startsNow = form.startMode === 'now';

  const { level } = form;
  // The text stays the same while only the clock moves on, so nothing is asked for twice.
  const { protectSurface = false, limitAuxFan = true, limitCoverFan = true } = options;
  const asked = JSON.stringify({ levels: levelsOf(options), protectSurface, limitAuxFan, limitCoverFan });
  useEffect(() => {
    if (plates.length > 0) measure({ plates, force, ...(JSON.parse(asked) as Omit<MeasureRequest, 'plates' | 'force'>) });
  }, [measure, plates, asked, force]);

  const planned = useMemo(() => plates.map((plate) => previewOf(times, plate, options)), [times, plates, options]);
  const key = fileKey(options, planned, startsNow);
  const { made, error: makeError } = useQuietFile(desk, key, key === null ? null : { plates, options }, !held);
  const fresh = made !== null && made.key === key;
  const outcome = made?.run.plates.find((plate) => plate.name === shown);
  // The file that was made was simulated from end to end, so its times are the better ones.
  const current = fresh && outcome ? previewFrom(outcome.report) : (planned[0] ?? null);
  // The last answer stays up, dimmed, while limits nobody has asked for before are worked out.
  const lastAnswer = useRef<{ plate: string; preview: Preview } | null>(null);
  if (current) lastAnswer.current = { plate: shown, preview: current };
  const preview = current ?? (lastAnswer.current?.plate === shown ? lastAnswer.current.preview : null);
  const settling = current === null && preview !== null;

  const at = times[shown];
  const sliced = useMemo(() => (at ? at.lead + at.normal.reduce((sum, seconds) => sum + seconds, 0) + at.tail : null), [at]);
  const { startAt = now, utcOffsetMinutes = 0 } = options;

  const previews = useMemo(() => {
    const { finishBy: _, addAtMost: __, ...free } = options;
    const found: LevelPreviews = {};
    const picks: LevelPick[] = level === OWN_LIMITS ? [...QUIET_LEVELS, OWN_LIMITS] : [...QUIET_LEVELS];
    for (const id of picks) {
      const cost = previewOf(times, shown, { ...free, level: id === OWN_LIMITS ? options.level : id });
      if (cost) found[id] = cost;
    }
    return found;
  }, [times, shown, options, level]);
  const costs = useMemo(() => {
    const found: LevelCosts = {};
    for (const [id, cost] of Object.entries(previews) as Array<[LevelPick, Preview]>) {
      const added = shownDelay(cost, startAt);
      found[id] = { added: added === 0 ? picker.noTime : `${added < 0 ? '−' : '+'}${format.duration(added)}`, finish: format.clock(startAt + cost.after * 1000, utcOffsetMinutes), jolts: cost.hardStarts };
    }
    return found;
  }, [previews, startAt, utcOffsetMinutes, picker, format]);

  const planAt = useCallback((startAt: number) => previewOf(times, shown, { ...options, startAt }), [times, shown, options]);
  const fullSpeedAt = useMemo(() => (current && !held ? fullSpeedStart(current, options, now, planAt) : null), [current, held, options, now, planAt]);

  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const answer = preview ? answerOf(preview, options, words) : null;
  const waiting = waits(form);
  const unchanged = preview !== null && preview.quietSeconds === 0 && !waiting;
  const error = desk.error ?? makeError;
  const code = error instanceof EngineError ? error.code : null;

  /** The file as it is now, and with the wait in it when the printer is to wait, which counts from this moment. */
  const give = (run: HushRun): Promise<HushRun> => (waiting ? waitingRun(run, (startAt - Date.now()) / 1000) : Promise.resolve(run));
  const giveAway = (then: (run: HushRun) => void): void => {
    if (!made) return;
    setGiving(true);
    setGiveProblem(null);
    give(made.run)
      .then(then, setGiveProblem)
      .finally(() => setGiving(false));
  };
  const save = (): void =>
    giveAway((run) => {
      saveBlob(run.output, run.fileName);
      setPrintOpen(true);
    });
  const plateOf = (run: HushRun): Blob => (run.plates.find((plate) => plate.name === shown) as HushRun['plates'][number]).gcode;
  useEffect(() => {
    if (!wanted || !fresh) return;
    setWanted(false);
    save();
  }, [wanted, fresh]);

  const download = (
    <button type="button" className="button button--light button--large" data-fresh={fresh} disabled={preview === null || unchanged || error !== null || giving || (waiting && !built.ok)} onClick={() => (fresh ? save() : setWanted(true))}>
      <DownloadIcon size={18} /> {wanted || giving ? t.moment : waiting ? t.downloadWaiting : t.download}
    </button>
  );

  return (
    <section className="tool">
      <header className="tonight on-night">
        <Landscape level={level === OWN_LIMITS ? form.own.base : level} sky="deep" hills={7} lie={HILLS} />
        <div className="wrap tonight__inner">
          <FileCard file={file} info={info} shape={desk.shapes[shown]} samplePrint={picked.samplePrint} onReplace={onReplace} />

          <div className="tonight__head">
            <div className={`tonight__answer${settling ? ' is-settling' : ''}`} aria-busy={settling}>
              <h1 ref={heading} tabIndex={-1}>
                {answer ? (
                  <>
                    <span>{answer.lead}</span> <span>{answer.done}</span>
                  </>
                ) : error ? (
                  t.refused
                ) : (
                  t.planning
                )}
              </h1>
              {answer ? <p className="lede">{answer.follow}</p> : null}
              {!answer && !error ? <Waiting fraction={desk.progress?.fraction ?? 0} stage={desk.progress?.stage ?? 'reading'} /> : null}
            </div>
            {error ? null : (
              <div className="tonight__get" ref={getRef}>
                {download}
                <p className="tonight__file">
                  {unchanged ? (
                    t.unchanged
                  ) : printOpen ? (
                    <>
                      {waiting ? t.savedWaiting(format.clock(startAt, utcOffsetMinutes)) : t.saved}{format.gap}
                      <button type="button" className="link-button" onClick={() => printSteps.current?.scrollIntoView({ block: 'center' })}>
                        {t.howToPrint}
                      </button>
                    </>
                  ) : fresh && made ? (
                    <>
                      <span className="mono">{made.run.fileName}</span>, {format.bytes(made.run.output.size)}
                    </>
                  ) : (
                    t.making
                  )}
                </p>
              </div>
            )}
          </div>

          {error ? (
            <Notice
              tone="error"
              title={code === NOT_U1 ? t.notU1 : code === 'breaks-off' ? t.breaksOff : STOPPED.includes(code) ? t.stopped : undefined}
              action={
                code === NOT_U1 ? (
                  <button type="button" className="button button--small" onClick={() => setForce(true)}>
                    {t.anyway}
                  </button>
                ) : undefined
              }
            >
              <p>
                <ErrorText error={error} />
              </p>
              {code === NOT_U1 ? <p>{t.anywayNote}</p> : null}
            </Notice>
          ) : (
            <>
              {answer?.pause ? <Notice tone="warning">{answer.pause}</Notice> : null}
              <Timing form={form} patch={patch} options={options} previews={previews} preview={current} sliced={sliced} now={now} held={held} onHold={setHeld} fullSpeedAt={fullSpeedAt} planAt={planAt} />
            </>
          )}
          {built.ok ? null : (
            <Notice tone="error" title={t.missing} live>
              {format.join(...built.errors)}
            </Notice>
          )}
          {giveProblem === null ? null : (
            <Notice tone="error" title={t.waitFailed} live>
              <ErrorText error={giveProblem} />
            </Notice>
          )}
          {info && info.plates.length > 1 ? (
            <div className="plates">
              <div className="plate-tabs" role="group" aria-label={t.plates}>
                {info.plates.map((plate, i) => (
                  <button key={plate.name} type="button" className="plate-tabs__tab" aria-pressed={i === plateIndex} onClick={() => setPlateIndex(i)}>
                    {t.plate(plate.name.replace(/\.gcode$/, '').replace('_', ' '))}
                  </button>
                ))}
              </div>
              <label className="plates__only">
                <input type="checkbox" checked={onlyShown} onChange={(event) => setOnlyShown(event.target.checked)} /> {t.onlyThis}
              </label>
            </div>
          ) : null}
          <p className="sr-only" role="status">
            {fresh && answer ? format.join(t.ready, answer.lead, answer.done, answer.follow) : ''}
          </p>
        </div>
      </header>

      {error ? null : (
        <div className="wrap tool__body">
          <section className="step" aria-labelledby="step-level">
            <h2 id="step-level">{t.howQuiet}</h2>
            <LevelPicker form={form} patch={patch} costs={costs} />
          </section>

          <section className="step" aria-labelledby="step-extras">
            <h2 id="step-extras">{t.fineTune}</h2>
            <Extras form={form} patch={patch} now={now} />
            <Reuse form={form} patch={patch} fileName={info?.fileName ?? file.name} preset={fresh && outcome ? outcome.presets.quiet : null} />
          </section>

          {made && outcome && answer ? (
            <section className="step" aria-labelledby="step-details">
              <h2 id="step-details">{t.details}</h2>
              <details ref={printSteps} className="disclosure" open={printOpen} onToggle={(event) => setPrintOpen(event.currentTarget.open)}>
                <summary>{t.howToPrintQuiet}</summary>
                <div className="print-panel">
                  <PrintSteps
                    timed={options.quietHours !== undefined}
                    waits={waiting ? format.duration((startAt - now) / 1000) : null}
                    plainFile={<PlainGcode run={made.run} outcome={outcome} onSave={() => giveAway((run) => saveBlob(plateOf(run), plateFileName(run.fileName, outcome.name, run.plates.length)))} />}
                  />
                  {LOCAL_MODE ? <SendToPrinter run={made.run} outcome={outcome} gcode={async () => plateOf(await give(made.run))} /> : null}
                </div>
              </details>
              <Details run={made.run} outcome={outcome} trace={desk.trace} shape={desk.shapes[shown]} options={options} sliced={info?.sliced ?? file} sourceName={info?.fileName ?? file.name} stale={!fresh} />
            </section>
          ) : null}
        </div>
      )}

      {answer && !unchanged && !getVisible && !error ? (
        <div className="tool-bar on-night">
          <div className="wrap tool-bar__inner">
            <p>
              <strong>{format.join(answer.lead, answer.done)}</strong>{format.gap}
              <span>{answer.follow}</span>
            </p>
            {download}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Waiting({ fraction, stage }: { fraction: number; stage: Stage | 'reading' }) {
  const { open: t } = useWords();
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    <div className="waiting">
      <p role="status">{t.stages[stage]}</p>
      <div className="progress" role="progressbar" aria-label={t.progress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className="progress__fill" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
