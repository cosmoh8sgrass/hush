import { useCallback, useEffect, useRef, useState } from 'react';
import { downloadPrint, folderForCopy, madeByHush, printFacts, printFiles, printPicture, uploadGcode, type PrintFacts, type PrintOnPrinter } from '@u1-hush/printer';
import { CheckIcon, FileIcon } from '../components/icons';
import { runHush, type HushRun } from '../engine';
import { formatClockWithDay, formatDuration, formatPercent, runtimeUtcOffset } from '../lib/format';
import { levelName } from '../lib/levels';
import { PATHS } from '../lib/route';
import { buildOptions, defaultForm, type FormState } from '../pages/tool/form';
import { rememberedForm } from '../pages/tool/settings';
import { usePrinter } from './usePrinter';

/** Two small questions and a picture for each, so older ones wait for a click. */
const PAGE = 6;
/** Whether Hush made a file is in its first lines, and those of an unchanged file stay the same. */
const known = new Map<string, Facts>();

interface Facts extends PrintFacts {
  hush: boolean;
  /** Address of the picture inside this page: its policy loads none from another computer. */
  image: string | null;
}

const keyOf = (base: string, { path, modified, bytes }: PrintOnPrinter): string => `${base}/${path}:${modified}:${bytes}`;

async function factsOf(base: string, file: PrintOnPrinter): Promise<Facts> {
  const key = keyOf(base, file);
  const before = known.get(key);
  if (before) return before;
  const [facts, hush] = await Promise.all([printFacts(base, file.path), madeByHush(base, file.path)]);
  const image = facts.picture === null ? null : await printPicture(base, facts.picture).then(URL.createObjectURL, () => null);
  const all = { ...facts, hush, image };
  known.set(key, all);
  return all;
}

/** "Night, for the whole print": what the owner last set on the page that quiets a file. */
function settingsWords(form: FormState): string {
  const level = form.level === 'own' ? 'your own limits' : levelName(form.level);
  if (form.when === 'whole') return `${level}, for the whole print`;
  const hours = form.windows.map(({ start, end }) => `${start} to ${end}`).join(' and ');
  return `${level}, for the layers between ${hours}${form.otherDays ? ', other hours on some days' : ''}, if the print starts now`;
}

type Work = { state: 'busy'; step: string; share: number | null } | { state: 'done'; text: string; made: boolean } | { state: 'failed'; text: string };

/** What the copy costs, next to the print as sliced. */
function costWords(run: HushRun): string {
  const report = run.plates[0]?.report;
  if (!report) return '';
  const added = report.timeAddedSeconds;
  const more = Math.abs(added) < 30 ? 'no longer' : `${formatDuration(added)} ${added > 0 ? 'longer' : 'shorter'}`;
  return `${formatDuration(report.after.time)}, ${more} than as sliced${Math.abs(added) < 30 ? '' : ` (${added > 0 ? '+' : '-'}${formatPercent(report.timeAddedPercent)})`}`;
}

function Row({ base, file, work, blocked, onQuiet }: { base: string; file: PrintOnPrinter; work: Work | null; blocked: boolean; onQuiet: () => void }) {
  const [facts, setFacts] = useState<Facts | null>(() => known.get(keyOf(base, file)) ?? null);
  useEffect(() => {
    let live = true;
    factsOf(base, file).then(
      (all) => live && setFacts(all),
      // The row still has its name and its button; the button says what is wrong.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [base, file]);

  const time = facts?.seconds ? `${formatDuration(facts.seconds)} ${facts.hush ? 'as Hush planned it' : "by the slicer's estimate"}` : null;
  const now = Date.now();
  const put = `put there ${formatClockWithDay(file.modified, now, runtimeUtcOffset(now)).replace(/^(\S+ ?[AP]?M?) on (.+)$/, '$2, $1')}`;
  return (
    <li className="print-file">
      <span className="print-file__picture">{facts?.image ? <img src={facts.image} alt="" width={56} height={56} /> : <FileIcon size={24} />}</span>
      <div className="print-file__about">
        <p>
          <strong>{file.name}</strong>
        </p>
        <p className="muted small">{[file.folder === '' ? null : `in ${file.folder}`, time, put].filter(Boolean).join(', ')}</p>
      </div>
      {facts?.hush ? (
        <span className="tag tag--quiet">Quiet</span>
      ) : (
        <button type="button" className="button button--small" aria-label={`Quiet copy of ${file.name}`} aria-disabled={blocked} onClick={() => blocked || onQuiet()}>
          Quiet copy
        </button>
      )}
      <div className="print-file__work" role="status">
        {work === null ? null : work.state === 'busy' ? (
          <>
            <progress value={work.share ?? undefined} aria-label={work.step} />
            <p className="muted small">{work.step}</p>
          </>
        ) : work.state === 'failed' ? (
          <p className="print-file__failed small">{work.text}</p>
        ) : (
          <p className="print-file__done small">
            {work.made ? <CheckIcon size={16} /> : null}
            <span>{work.text}</span>
          </p>
        )}
      </div>
    </li>
  );
}

function FileList({ base }: { base: string }) {
  const [files, setFiles] = useState<PrintOnPrinter[] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [many, setMany] = useState(PAGE);
  const [form] = useState<FormState>(() => rememberedForm(Date.now()) ?? defaultForm());
  const [job, setJob] = useState<{ path: string; work: Work } | null>(null);
  const stop = useRef(new AbortController());

  const load = useCallback(async (): Promise<void> => {
    try {
      setFiles(await printFiles(base));
      setTrouble(null);
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : String(error));
    }
  }, [base]);
  useEffect(() => {
    const mine = new AbortController();
    stop.current = mine;
    void load();
    return () => mine.abort();
  }, [load]);

  const quiet = async (file: PrintOnPrinter): Promise<void> => {
    const { signal } = stop.current;
    const say = (work: Work): void => void (signal.aborted || setJob({ path: file.path, work }));
    say({ state: 'busy', step: 'Fetching it from the printer', share: 0 });
    try {
      const built = buildOptions(form, Date.now());
      if (!built.ok) throw new Error(built.errors.join(' '));
      const bytes = await downloadPrint(base, file.path, (share) => say({ state: 'busy', step: 'Fetching it from the printer', share }), signal);
      say({ state: 'busy', step: 'Making it quiet, here in the browser', share: null });
      const run = await runHush(new File([bytes], file.name), built.options, signal);
      const plate = run.plates[0];
      if (!plate || plate.report.layers.every(({ level }) => level === 'normal')) {
        say({ state: 'done', made: false, text: 'Started now, this print does not reach your quiet hours, so there is nothing to change and no copy was made.' });
        return;
      }
      say({ state: 'busy', step: 'Putting the quiet copy on the printer', share: null });
      const path = await uploadGcode(base, plate.gcode, run.fileName, folderForCopy(file));
      say({ state: 'done', made: true, text: `On the printer as ${path}: ${costWords(run)}. Start it on the printer's touchscreen.` });
      await load();
    } catch (error) {
      if (!signal.aborted) say({ state: 'failed', text: error instanceof Error ? error.message : String(error) });
    }
  };

  if (files === null) return <p className="muted">{trouble ?? 'Asking the printer for its files.'}</p>;
  const busy = job?.work.state === 'busy';
  return (
    <div className="print-files">
      <p>
        A quiet copy gets <strong>{settingsWords(form)}</strong>. <a href={`#${PATHS.quiet}`}>Change it with any file</a>. The sliced file stays as it is.
      </p>
      {trouble === null ? null : (
        <p className="print-file__failed small" role="alert">
          {trouble}
        </p>
      )}
      {files.length === 0 ? (
        <p className="muted">There are no prints on the printer.</p>
      ) : (
        <ul>
          {files.slice(0, many).map((file) => (
            <Row key={`${file.path}:${file.modified}`} base={base} file={file} work={job?.path === file.path ? job.work : null} blocked={busy} onQuiet={() => void quiet(file)} />
          ))}
        </ul>
      )}
      <div className="print-files__more">
        {files.length > many ? (
          <button type="button" className="button button--quiet" onClick={() => setMany(many + 2 * PAGE)}>
            Show older ones ({files.length - many})
          </button>
        ) : null}
        <button type="button" className="button button--quiet" onClick={() => void load()}>
          Look again
        </button>
      </div>
    </div>
  );
}

/** Local mode: the prints on the printer, with a button that puts a quiet copy next to one. It never starts a print. */
export function FilesOnPrinter() {
  const { connection } = usePrinter();
  if (connection.status !== 'ok') return <p className="muted">Connect to the printer above and its files appear here.</p>;
  return <FileList key={connection.base} base={connection.base} />;
}
