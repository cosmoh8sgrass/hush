import { keep, kept } from './keep';

/** A folder on the owner's disk that the page may read and write, in browsers that have such a thing. */
type PickFolder = (options: { id: string; mode: 'readwrite'; startIn?: 'downloads' }) => Promise<FileSystemDirectoryHandle>;

const picker = (): PickFolder | undefined => (globalThis as { showDirectoryPicker?: PickFolder }).showDirectoryPicker;

export const canUseFolders = (): boolean => picker() !== undefined;

const LAST = 'folder';

/** The folder that was watched last, in this browser. */
export const lastFolder = (): Promise<FileSystemDirectoryHandle | undefined> => (canUseFolders() ? kept<FileSystemDirectoryHandle>(LAST) : Promise.resolve(undefined));
export const keepFolder = (folder: FileSystemDirectoryHandle): Promise<unknown> => keep(LAST, folder);

/** A folder from an earlier visit has to be allowed again. The browser asks, and only right after a click. */
export async function reopenFolder(folder: FileSystemDirectoryHandle): Promise<boolean> {
  const handle = folder as FileSystemDirectoryHandle & { requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState> };
  return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
}

/** Null when the owner changed their mind. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await picker()?.({ id: 'hush', mode: 'readwrite', startIn: 'downloads' })) ?? null;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}

export async function writeInto(folder: FileSystemDirectoryHandle, name: string, content: Blob): Promise<void> {
  const handle = await folder.getFileHandle(name, { create: true });
  const file = await handle.createWritable();
  try {
    await file.write(content);
  } catch (error) {
    await file.abort();
    throw error;
  }
  await file.close();
}

/** One version of one file. */
const versionOf = (file: File): string => `${file.name}\n${file.size}\n${file.lastModified}`;

/**
 * Tells files that are new, or written again, from those it has seen. A slicer needs a while to write a
 * big file, so one is taken only when it looks the same twice in a row.
 */
export class FolderWatch {
  private readonly seen = new Set<string>();
  private growing = new Set<string>();
  /** Files that were there at the first look. */
  before: File[] = [];
  private started = false;

  constructor(
    private readonly folder: FileSystemDirectoryHandle,
    private readonly wanted: (name: string) => boolean,
  ) {}

  /** Files that have come since the last look and are complete. */
  async look(): Promise<File[]> {
    const files: File[] = [];
    for await (const entry of (this.folder as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (entry.kind !== 'file' || !this.wanted(entry.name)) continue;
      // A file can be gone, or held by the slicer, between the list and the look.
      const file = await (entry as FileSystemFileHandle).getFile().catch(() => null);
      if (file) files.push(file);
    }
    if (!this.started) {
      this.started = true;
      this.before = files;
      for (const file of files) this.seen.add(versionOf(file));
      return [];
    }
    const fresh = files.filter((file) => file.size > 0 && !this.seen.has(versionOf(file)));
    const complete = fresh.filter((file) => this.growing.has(versionOf(file)));
    this.growing = new Set(fresh.map(versionOf));
    for (const file of complete) this.seen.add(versionOf(file));
    return complete;
  }
}
