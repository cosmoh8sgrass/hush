import { useCallback, useEffect, useRef, useState } from 'react';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import {
  EngineError,
  inspectFile,
  isCancelled,
  loadLevels,
  runHush,
  SAMPLE_MODE,
  type FileInfo,
  type HushErrorCode,
  type HushRun,
} from '../engine';
import { useNow } from '../lib/hooks';
import { LEVEL_LOOK } from '../lib/levels';
import { DropZone, FileCard } from './tool/DropZone';
import { acceptsFileName, buildOptions, defaultForm, formSignature, sampleForm, type FormState, type Submitted } from './tool/form';
import { Extras, LevelPicker, PlatePicker, WhenPicker, type LevelsState } from './tool/Options';
import { Result } from './tool/Result';
import { fetchSample, type SamplePrint } from './tool/samples';

type Picked =
  | { status: 'none' }
  | { status: 'rejected'; message: string }
  | { status: 'reading'; file: File; samplePrint: boolean }
  | { status: 'ready'; file: File; samplePrint: boolean; info: FileInfo }
  | { status: 'failed'; file: File; samplePrint: boolean; message: string };

type Job =
  | { status: 'idle' }
  | { status: 'running'; fraction: number; stage: string }
  | { status: 'done'; run: HushRun; submitted: Submitted; sourceName: string; source: File }
  | { status: 'failed'; message: string; code: HushErrorCode | null }
  | { status: 'cancelled' };

/** The engine's code for a file that was not sliced for a U1. It refuses those unless told to go on. */
const NOT_U1: HushErrorCode = 'not-u1';

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : String(error);
}

export function ToolPage({ active }: { active: boolean }) {
  const now = useNow(30_000);
  const [form, setForm] = useState<FormState>(() => (SAMPLE_MODE ? sampleForm(Date.now()) : defaultForm()));
  const [levels, setLevels] = useState<LevelsState>({ table: null, error: null });
  const [picked, setPicked] = useState<Picked>({ status: 'none' });
  const [plates, setPlates] = useState<'all' | string>('all');
  const [job, setJob] = useState<Job>({ status: 'idle' });
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  // Set once the owner has chosen to process a file that was sliced for another printer. Per file.
  const [force, setForce] = useState(false);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);

  // A sample print is run as soon as it is open, so a visitor sees a result after one click.
  const runWhenReady = useRef(false);
  const inspectAbort = useRef<AbortController | null>(null);
  const runAbort = useRef<AbortController | null>(null);
  const resultHeading = useRef<HTMLHeadingElement | null>(null);
  const errorBox = useRef<HTMLDivElement | null>(null);

  const patch = useCallback((change: Partial<FormState>) => {
    setForm((current) => ({ ...current, ...change }));
    setErrors([]);
  }, []);

  useEffect(() => {
    let live = true;
    loadLevels().then(
      (table) => live && setLevels({ table, error: null }),
      (error: unknown) => live && setLevels({ table: null, error: messageOf(error) }),
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(
    () => () => {
      inspectAbort.current?.abort();
      runAbort.current?.abort();
    },
    [],
  );

  const selectFile = useCallback((file: File, samplePrint: boolean = false) => {
    inspectAbort.current?.abort();
    runAbort.current?.abort();
    setJob({ status: 'idle' });
    setErrors([]);
    setPlates('all');
    setForce(false);
    runWhenReady.current = samplePrint;

    if (!acceptsFileName(file.name)) {
      setPicked({
        status: 'rejected',
        message: `"${file.name}" is not a sliced file. Hush reads .gcode and .gcode.3mf files. In Snapmaker Orca, slice the plate and export the G-code.`,
      });
      return;
    }

    const controller = new AbortController();
    inspectAbort.current = controller;
    setPicked({ status: 'reading', file, samplePrint });
    inspectFile(file, controller.signal).then(
      (info) => {
        if (controller.signal.aborted) return;
        setPicked({ status: 'ready', file, samplePrint, info });
        const only = info.plates.length === 1 ? info.plates[0] : undefined;
        setPlates(only ? only.name : 'all');
      },
      (error: unknown) => {
        if (controller.signal.aborted || isCancelled(error)) return;
        setPicked({ status: 'failed', file, samplePrint, message: messageOf(error) });
      },
    );
  }, []);

  const loadSample = useCallback(
    (sample: SamplePrint) => {
      // With sample data nothing is read, so there is nothing to fetch either.
      if (SAMPLE_MODE) {
        selectFile(new File(['; Hush sample data\n'], sample.fileName), true);
        return;
      }
      inspectAbort.current?.abort();
      const controller = new AbortController();
      inspectAbort.current = controller;
      setLoadingSample(sample.fileName);
      setPicked({ status: 'none' });
      fetchSample(sample, controller.signal)
        .then(
          (file) => {
            if (!controller.signal.aborted) selectFile(file, true);
          },
          (error: unknown) => {
            if (controller.signal.aborted || isCancelled(error)) return;
            setPicked({ status: 'rejected', message: messageOf(error) });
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
      const file = event.dataTransfer?.files[0];
      if (file) selectFile(file);
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [active, selectFile]);

  const clearFile = (): void => {
    runWhenReady.current = false;
    inspectAbort.current?.abort();
    runAbort.current?.abort();
    setPicked({ status: 'none' });
    setJob({ status: 'idle' });
    setErrors([]);
    setForce(false);
  };

  const start = (forced: boolean = force): void => {
    if (picked.status !== 'ready') return;
    const built = buildOptions(form, Date.now());
    if (!built.ok) {
      setErrors(built.errors);
      requestAnimationFrame(() => errorBox.current?.focus());
      return;
    }
    setErrors([]);
    const controller = new AbortController();
    runAbort.current = controller;
    setJob({ status: 'running', fraction: 0, stage: 'Starting' });

    // The engine can report progress thousands of times; the page repaints at most once a frame.
    let latest: { fraction: number; stage: string } | null = null;
    let frame = 0;
    const onProgress = (fraction: number, stage: string): void => {
      latest = { fraction, stage };
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = latest;
        if (next && !controller.signal.aborted) {
          setJob((current) => (current.status === 'running' ? { status: 'running', ...next } : current));
        }
      });
    };

    const { file } = picked;
    const options = forced ? { ...built.options, force: true } : built.options;
    runHush(file, { plates: plates === 'all' ? 'all' : [plates], options }, { onProgress, signal: controller.signal }).then(
      (run) => {
        if (controller.signal.aborted) return;
        cancelAnimationFrame(frame);
        setJob({ status: 'done', run, submitted: built.submitted, sourceName: file.name, source: file });
      },
      (error: unknown) => {
        cancelAnimationFrame(frame);
        if (isCancelled(error)) {
          setJob({ status: 'cancelled' });
          return;
        }
        if (controller.signal.aborted) return;
        setJob({ status: 'failed', message: messageOf(error), code: error instanceof EngineError ? error.code : null });
      },
    );
  };

  // After the commit, not in a frame callback: a result set from the engine's promise can
  // reach the screen after the next frame, and the heading does not exist until it does.
  useEffect(() => {
    if (job.status === 'done') resultHeading.current?.focus();
  }, [job]);

  useEffect(() => {
    if (picked.status !== 'ready' || !runWhenReady.current) return;
    runWhenReady.current = false;
    start();
  }, [picked]);

  const processAnyway = (): void => {
    setForce(true);
    start(true);
  };

  const ready = picked.status === 'ready';
  const running = job.status === 'running';
  const levelName = LEVEL_LOOK[form.level].name;

  const summary: Array<[string, string]> = [
    ['Level', levelName],
    ['Quiet', form.abTest ? 'Every other block' : form.when === 'whole' ? 'The whole print' : form.windows.map((w) => `${w.start} to ${w.end}`).join(', ')],
    ['Starts', form.startMode === 'now' ? 'Now' : 'At the time you set'],
  ];

  return (
    <section className="tool">
      <PageTop
        title="Quiet a file"
        lede="Choose how quiet and when, and see what it costs in time before you print. Your file never leaves this browser."
      >
        <section aria-label="Your file" className="tool__file">
          {picked.status === 'none' || picked.status === 'rejected' ? (
            <>
              <DropZone onFile={selectFile} onSample={loadSample} loadingSample={loadingSample} dragging={dragging} />
              {picked.status === 'rejected' ? <Notice tone="error">{picked.message}</Notice> : null}
            </>
          ) : (
            <>
              <FileCard
                file={picked.file}
                info={picked.status === 'ready' ? picked.info : null}
                status={picked.status}
                sample={SAMPLE_MODE}
                samplePrint={picked.samplePrint}
                onReplace={clearFile}
                onCancel={clearFile}
              />
              {picked.status === 'failed' ? (
                <Notice tone="error" title="This file could not be opened.">
                  The engine reported: {picked.message}
                </Notice>
              ) : null}
              {picked.status === 'ready' && picked.info.plates.length > 1 ? (
                <PlatePicker info={picked.info} value={plates} onChange={setPlates} />
              ) : null}
            </>
          )}
        </section>
      </PageTop>

      <div className="wrap tool__body">
        <div className="tool__options">
          <section className="step" aria-labelledby="step-level">
            <h2 id="step-level">How quiet</h2>
            <LevelPicker form={form} patch={patch} levels={levels} />
          </section>
          <section className="step" aria-labelledby="step-when">
            <h2 id="step-when">When</h2>
            <WhenPicker form={form} patch={patch} now={now} />
          </section>
          <section className="step" aria-labelledby="step-extras">
            <h2 id="step-extras">Extras</h2>
            <Extras form={form} patch={patch} levels={levels} />
          </section>
        </div>

        <section className="run" aria-label="Make the quiet file">
          <dl className="run__summary">
            {summary.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          {errors.length > 0 ? (
            <div ref={errorBox} tabIndex={-1} className="error-summary">
              <Notice tone="error" title="Check these before running">
                <ul>
                  {errors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              </Notice>
            </div>
          ) : null}

          {running ? (
            <div className="progress-card">
              <div className="progress-card__head">
                <p className="progress-card__stage" role="status">
                  {job.stage}
                </p>
                <p className="progress-card__percent mono">{Math.round(job.fraction * 100)} %</p>
              </div>
              <div
                className="progress"
                role="progressbar"
                aria-label="Progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(job.fraction * 100)}
              >
                <div className="progress__fill" style={{ width: `${Math.min(100, Math.max(0, job.fraction * 100))}%` }} />
              </div>
              <button type="button" className="button" onClick={() => runAbort.current?.abort()}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="run__action">
              <button type="button" className="button button--primary button--large" disabled={!ready} onClick={() => start()}>
                {job.status === 'done' ? 'Run again' : `Quiet this file at ${levelName}`}
              </button>
              {!ready ? (
                <p className="muted small">
                  {picked.status === 'reading'
                    ? 'Opening the file.'
                    : picked.status === 'failed'
                      ? 'Choose a file that opens to continue.'
                      : 'Choose a file first.'}
                </p>
              ) : null}
            </div>
          )}

          {job.status === 'cancelled' ? (
            <Notice tone="info" live>
              Cancelled. Nothing was written.
            </Notice>
          ) : null}
          {job.status === 'failed' ? (
            <Notice
              tone="error"
              title="Hush could not process this file."
              action={
                job.code === NOT_U1 && ready ? (
                  <button type="button" className="button button--small" onClick={processAnyway}>
                    Process it anyway
                  </button>
                ) : undefined
              }
            >
              <p>The engine reported: {job.message}</p>
              {job.code === NOT_U1 && ready ? (
                <p>
                  Hush writes commands that only U1 firmware has. If you know this file is for a U1, you can process it
                  anyway.
                </p>
              ) : null}
            </Notice>
          ) : null}
        </section>
      </div>

      {job.status === 'done' ? (
        <section className="wrap tool__result" aria-labelledby="result-title">
          <h2 id="result-title" tabIndex={-1} ref={resultHeading}>
            Your quiet file<span className="sr-only">, made from {job.sourceName}</span>
          </h2>
          <Result
            run={job.run}
            submitted={job.submitted}
            sourceName={job.sourceName}
            source={job.source}
            stale={job.submitted.signature !== formSignature(form)}
          />
        </section>
      ) : null}
    </section>
  );
}
