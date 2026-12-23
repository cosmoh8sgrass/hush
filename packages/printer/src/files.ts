import { isHushed } from '@u1-hush/core';
import { PrinterError, getResult, noAnswer } from './moonraker.js';

/** The prints that are on the printer: what they are, which of them Hush made, and their G-code. */

export interface PrintOnPrinter {
  /** Path in the printer's `gcodes` folder, "lamps/shade.gcode". */
  path: string;
  name: string;
  /** "lamps", or '' for the top folder. */
  folder: string;
  bytes: number;
  /** When it was written, by the printer's clock, in milliseconds. */
  modified: number;
}

/** Where a USB stick shows up in the list: `USB_GCODE_DIR` in file_manager.py. */
const USB_FOLDER = '.udisk';

const cut = (path: string): { folder: string; name: string } => {
  const at = path.lastIndexOf('/');
  return { folder: path.slice(0, Math.max(0, at)), name: path.slice(at + 1) };
};

export const onUsbStick = ({ path }: Pick<PrintOnPrinter, 'path'>): boolean => path.startsWith(`${USB_FOLDER}/`);

/** The folder a quiet copy goes to: next to its file, and never onto a USB stick, which the owner may pull out. */
export const folderForCopy = (file: Pick<PrintOnPrinter, 'path' | 'folder'>): string => (onUsbStick(file) ? '' : file.folder);

/** Every print in the printer's list, the newest first. */
export async function printFiles(base: string): Promise<PrintOnPrinter[]> {
  const list = await getResult(base, '/server/files/list?root=gcodes');
  if (!Array.isArray(list)) throw new PrinterError(`${base} did not give its list of files.`);
  return (list as Array<Record<string, unknown>>)
    .flatMap(({ path, size, modified }) =>
      typeof path === 'string' && typeof size === 'number' && typeof modified === 'number' ? [{ path, ...cut(path), bytes: size, modified: modified * 1000 }] : [],
    )
    .sort((a, b) => b.modified - a.modified);
}

export interface PrintFacts {
  /** How long the file says it takes. The slicer's estimate, or Hush's own in a file it made. */
  seconds: number | null;
  layers: number | null;
  /** Path of the picture in the `gcodes` folder. */
  picture: string | null;
}

/** Big enough for a sharp picture in a list, small enough that twenty of them load at once. */
const PICTURE_WIDTH = 96;

/** What the printer has read out of a file. Every fact is null for a file it has not looked at. */
export async function printFacts(base: string, path: string): Promise<PrintFacts> {
  let facts: Record<string, unknown> = {};
  try {
    facts = (await getResult(base, `/server/files/metadata?filename=${encodeURIComponent(path)}`)) as Record<string, unknown>;
  } catch (error) {
    // Moonraker refuses this for a file it could not read. The file is there all the same.
    if (!(error instanceof PrinterError) || error.status === null) throw error;
  }
  const count = (value: unknown): number | null => (typeof value === 'number' && value > 0 ? value : null);
  const pictures = (Array.isArray(facts['thumbnails']) ? (facts['thumbnails'] as Array<Record<string, unknown>>) : [])
    .flatMap(({ width, relative_path: at }) => (typeof width === 'number' && typeof at === 'string' ? [{ width, at }] : []))
    .sort((a, b) => a.width - b.width);
  const picture = pictures.find(({ width }) => width >= PICTURE_WIDTH) ?? pictures.at(-1);
  // Snapmaker's fork gives the path from the top of `gcodes`, also for a file in a folder (metadata.py).
  return { seconds: count(facts['estimated_time']), layers: count(facts['layer_count']), picture: picture?.at ?? null };
}

const addressOf = (base: string, path: string): string => `${base}/server/files/gcodes/${path.split('/').map(encodeURIComponent).join('/')}`;

async function openFile(base: string, path: string, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    // The name can stay the same when the slicer sends a new file, so no copy from before will do.
    response = await fetch(addressOf(base, path), { cache: 'no-store', ...(signal ? { signal } : {}) });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw noAnswer(base);
  }
  if (response.status === 404) throw new PrinterError(`${path} is not on the printer any more.`, 404);
  if (!response.ok) throw new PrinterError(`The printer did not hand out ${path} (error ${response.status}).`, response.status);
  return response;
}

/** Read a file until `enough` says so. The rest is not asked for. */
async function readFile(response: Response, onBytes: (total: number) => boolean): Promise<Uint8Array<ArrayBuffer>> {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value);
    total += part.value.byteLength;
    if (onBytes(total)) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

/** A picture out of the `gcodes` folder. */
export const printPicture = async (base: string, path: string): Promise<Blob> => (await openFile(base, path)).blob();

/** The G-code of a print. A large one over Wi-Fi takes minutes, so there is no time limit and `onProgress` hears how far it is. */
export async function downloadPrint(base: string, path: string, onProgress?: (share: number) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const response = await openFile(base, path, signal);
  const all = Number(response.headers.get('content-length'));
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readFile(response, (total) => {
      if (all > 0) onProgress?.(total / all);
      return false;
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new PrinterError(`The connection to ${base} broke off while ${path} was on its way. Try again.`);
  }
  // A connection that ends early looks like the end of the file, and half a print must not be made quiet.
  if (all > 0 && bytes.byteLength !== all) throw new PrinterError(`Only a part of ${path} came through. Try again.`);
  return bytes;
}

/** Hush signs a file right below the slicer's own heading, which is shorter than this. */
const HEAD_BYTES = 8192;

/** Whether Hush made a file, read from its first lines. The name says nothing: an owner may have changed it. */
export async function madeByHush(base: string, path: string): Promise<boolean> {
  const head = await readFile(await openFile(base, path), (total) => total >= HEAD_BYTES);
  return isHushed(head);
}
