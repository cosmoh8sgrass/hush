import { useEffect, useRef, useState } from 'react';
import { isCancelled, isQuietFile, runHush, type EngineOptions, type HushRun } from '../../engine';
import { FolderWatch, writeInto } from '../../lib/folder';
import { PageError } from '../../i18n/said';
import { useWords, type ToolWords } from '../../i18n/tool';
import { tell } from '../../lib/notify';
import { learn, type KnownTimes } from './answer';
import { acceptsFileName, hasQuietName } from './form';

/** Several print files with the same settings: a pile of them, or whatever arrives in a folder. */
export type Many = { files: File[] } | { folder: FileSystemDirectoryHandle };

export interface Row {
  key: string;
  file: File;
  /** The settings `run` was made with, or null while it waits. */
  settings: string | null;
  run: HushRun | null;
  /** Layer times of its plates, which say what any other start would do. */
  times: KnownTimes;
  problem: unknown;
}

const rowOf = (file: File): Row => ({ key: `${file.name}-${file.size}-${file.lastModified}`, file, settings: null, run: null, times: {}, problem: null });

export interface ManyState {
  rows: Row[];
  /** The one that is being made. */
  working: string | null;
  /** Files that were in the folder before it was watched. */
  earlier: File[];
  takeEarlier: () => void;
  /** Why the folder cannot be read, or null. */
  problem: unknown;
}

/**
 * Makes one file after another, each at a desk of its own. New settings make a pile again; in a
 * folder they count from the next file on, because the earlier ones may be printing already.
 * `give` makes a finished file ready for the folder it goes to. `starts` has a start of its own for
 * each file of a pile that is printed in order.
 */
export function useMany(many: Many, options: EngineOptions, startsNow: boolean, starts: ReadonlyMap<string, number> | null, give: (run: HushRun) => Promise<HushRun>): ManyState {
  const folder = 'folder' in many ? many.folder : null;
  const [rows, setRows] = useState<Row[]>(() => ('files' in many ? many.files.map(rowOf) : []));
  const [earlier, setEarlier] = useState<File[]>([]);
  const [problem, setProblem] = useState<unknown>(null);
  const shared = JSON.stringify({ ...options, startAt: startsNow ? null : options.startAt });
  const settingsOf = ({ key }: Row): string => (starts?.has(key) ? `${starts.get(key)} ${JSON.stringify({ ...options, startAt: null })}` : shared);
  const latest = useRef(options);
  latest.current = options;
  const { many: t, format } = useWords();
  const words = useRef({ t, format });
  words.current = { t, format };
  const giving = useRef(give);
  giving.current = give;

  const add = (files: File[]): void => setRows((before) => [...files.map(rowOf), ...before.filter((row) => !files.some((file) => file.name === row.file.name))]);

  const next = rows.find((row) => (folder ? row.settings === null : row.settings !== settingsOf(row)));
  const key = next?.key ?? null;
  const settings = next ? settingsOf(next) : shared;
  const during = folder ? null : settings;
  useEffect(() => {
    if (!next) return;
    const stop = new AbortController();
    const done = (change: Pick<Row, 'run' | 'problem'> & Partial<Pick<Row, 'times'>>): void => {
      if (!stop.signal.aborted) setRows((all) => all.map((row) => (row.key === next.key ? { ...row, ...change, settings } : row)));
    };
    const own = starts?.get(next.key);
    const startAt = own ?? (startsNow ? Date.now() : latest.current.startAt);
    let times: KnownTimes = {};
    runHush(next.file, { ...latest.current, ...(startAt === undefined ? {} : { startAt }) }, stop.signal, folder || !latest.current.quietHours ? undefined : (measured) => (times = learn(times, measured)))
      .then(async (run) => {
        if (folder && !stop.signal.aborted) {
          await deliver(folder, await giving.current(run));
          tell(words.current.t.isReady(run.fileName), laterThanSliced(run, words.current));
        }
        done({ run, times, problem: null });
      })
      .catch((error: unknown) => {
        if (!isCancelled(error)) done({ run: null, problem: error });
      });
    return () => stop.abort();
  }, [key, during]);

  useEffect(() => {
    if (!folder) return;
    const watch = new FolderWatch(folder, (name) => acceptsFileName(name) && !hasQuietName(name));
    const ticker = new Worker(new URL('../../lib/ticker.ts', import.meta.url), { type: 'module' });
    let live = true;
    let looking = false;
    const look = async (): Promise<void> => {
      if (looking) return;
      looking = true;
      try {
        const files = await watch.look();
        if (!live) return;
        if (files.length > 0) add(files);
        setProblem(null);
      } catch (error) {
        if (live) setProblem(error);
      }
      looking = false;
    };
    void look().then(() => live && setEarlier(watch.before));
    ticker.onmessage = () => void look();
    return () => {
      live = false;
      ticker.terminate();
    };
  }, [folder]);

  const takeEarlier = (): void => {
    add(earlier);
    setEarlier([]);
  };
  return { rows, working: key, earlier, takeEarlier, problem };
}

function laterThanSliced({ plates }: HushRun, { t, format }: { t: ToolWords['many']; format: ToolWords['format'] }): string {
  const added = plates.reduce((sum, { report }) => sum + report.timeAddedSeconds, 0);
  return added < 30 ? t.noLonger : t.longer(format.durationWords(added));
}

/** Next to the sliced file. A file of that name that Hush did not make stays as it is. */
async function deliver(folder: FileSystemDirectoryHandle, run: HushRun): Promise<void> {
  const there = await folder.getFileHandle(run.fileName).then(
    (handle) => handle.getFile(),
    () => null,
  );
  if (there && there.size > 0 && !(await isQuietFile(there))) throw new PageError((t) => t.many.alreadyThere(run.fileName));
  await writeInto(folder, run.fileName, run.output);
}
