import { useEffect, useRef, useState } from 'react';
import { isCancelled, isQuietFile, runHush, type EngineOptions, type HushRun } from '../../engine';
import { FolderWatch, writeInto } from '../../lib/folder';
import { acceptsFileName, hasQuietName } from './form';

/** Several print files with the same settings: a pile of them, or whatever arrives in a folder. */
export type Many = { files: File[] } | { folder: FileSystemDirectoryHandle };

export interface Row {
  key: string;
  file: File;
  /** The settings `run` was made with, or null while it waits. */
  settings: string | null;
  run: HushRun | null;
  problem: string | null;
}

const LOOK_EVERY_MS = 1500;

const rowOf = (file: File): Row => ({ key: `${file.name}-${file.size}-${file.lastModified}`, file, settings: null, run: null, problem: null });

const messageOf = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : String(error));

export interface ManyState {
  rows: Row[];
  /** The one that is being made. */
  working: string | null;
  /** Files that were in the folder before it was watched. */
  earlier: File[];
  takeEarlier: () => void;
  problem: string | null;
}

/**
 * Makes one file after another, each at a desk of its own. New settings make a pile again; in a
 * folder they count from the next file on, because the earlier ones may be printing already.
 */
export function useMany(many: Many, options: EngineOptions, startsNow: boolean): ManyState {
  const folder = 'folder' in many ? many.folder : null;
  const [rows, setRows] = useState<Row[]>(() => ('files' in many ? many.files.map(rowOf) : []));
  const [earlier, setEarlier] = useState<File[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const settings = JSON.stringify({ ...options, startAt: startsNow ? null : options.startAt });
  const latest = useRef(options);
  latest.current = options;

  const add = (files: File[]): void => setRows((before) => [...files.map(rowOf), ...before.filter((row) => !files.some((file) => file.name === row.file.name))]);

  const next = rows.find((row) => (folder ? row.settings === null : row.settings !== settings));
  const key = next?.key ?? null;
  const during = folder ? null : settings;
  useEffect(() => {
    if (!next) return;
    const stop = new AbortController();
    const done = (change: Pick<Row, 'run' | 'problem'>): void => {
      if (!stop.signal.aborted) setRows((all) => all.map((row) => (row.key === next.key ? { ...row, ...change, settings } : row)));
    };
    const { startAt: _, ...rest } = latest.current;
    runHush(next.file, startsNow ? { ...rest, startAt: Date.now() } : latest.current, stop.signal)
      .then(async (run) => {
        if (folder && !stop.signal.aborted) await deliver(folder, run);
        done({ run, problem: null });
      })
      .catch((error: unknown) => {
        if (!isCancelled(error)) done({ run: null, problem: messageOf(error) });
      });
    return () => stop.abort();
  }, [key, during]);

  useEffect(() => {
    if (!folder) return;
    const watch = new FolderWatch(folder, (name) => acceptsFileName(name) && !hasQuietName(name));
    let timer: ReturnType<typeof setTimeout>;
    let live = true;
    const look = async (): Promise<void> => {
      try {
        const files = await watch.look();
        if (!live) return;
        if (files.length > 0) add(files);
        setProblem(null);
      } catch (error) {
        if (live) setProblem(messageOf(error));
      }
      if (live) timer = setTimeout(look, LOOK_EVERY_MS);
    };
    void look().then(() => live && setEarlier(watch.before));
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [folder]);

  const takeEarlier = (): void => {
    add(earlier);
    setEarlier([]);
  };
  return { rows, working: key, earlier, takeEarlier, problem };
}

/** Next to the sliced file. A file of that name that Hush did not make stays as it is. */
async function deliver(folder: FileSystemDirectoryHandle, run: HushRun): Promise<void> {
  const there = await folder.getFileHandle(run.fileName).then(
    (handle) => handle.getFile(),
    () => null,
  );
  if (there && there.size > 0 && !(await isQuietFile(there))) throw new Error(`${run.fileName} is already there and Hush did not make it, so it was left alone.`);
  await writeInto(folder, run.fileName, run.output);
}
