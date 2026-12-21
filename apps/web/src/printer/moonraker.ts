/**
 * The few calls Hush makes to the printer in local mode. Every endpoint here was read in
 * Snapmaker's Moonraker fork (github.com/Snapmaker/u1-moonraker, firmware 2.2.0):
 *
 *   GET  /printer/info, /printer/objects/list   klippy_apis.py, served by Klipper's webhooks.py
 *   POST /printer/gcode/script?script=…         the same
 *   GET  /server/gcode_store?count=…            components/data_store.py
 *   POST /server/files/upload                   components/application.py, multipart `file`, `root`, `print`
 *
 * None of it has been run against a real printer yet; the UI says so wherever it is used.
 */

/** Moonraker's own port. The LAN probe in the project notes found it open on a stock U1. */
const MOONRAKER_PORT = 7125;
const REQUEST_TIMEOUT_MS = 8000;

/** A failure the owner can act on. The message is shown as it is. */
export class PrinterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrinterError';
  }
}

export type AddressResult = { ok: true; base: string } | { ok: false; error: string };

/**
 * Turn what the owner typed into the address of Moonraker. "192.168.1.42" and "u1.local"
 * get Moonraker's port; a port the owner typed is kept.
 */
export function printerBase(input: string): AddressResult {
  const typed = input.trim();
  if (typed === '') return { ok: false, error: "Type the printer's address, for example 192.168.1.42." };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(typed);
  if (scheme && scheme[1]?.toLowerCase() !== 'http') {
    return { ok: false, error: 'The printer answers on plain http. Leave out the part before the address.' };
  }
  const rest = (scheme ? typed.slice(scheme[0].length) : typed).replace(/[/?#].*$/, '');
  const match = /^([a-z0-9]([a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i.exec(rest);
  if (!match) return { ok: false, error: `"${typed}" is not an address. Use something like 192.168.1.42.` };
  const port = match[3] === undefined ? MOONRAKER_PORT : Number(match[3]);
  if (port < 1 || port > 65535) return { ok: false, error: `${match[3]} is not a port number.` };
  return { ok: true, base: `http://${match[1]?.toLowerCase()}:${port}` };
}

interface ErrorBody {
  error?: { message?: unknown };
}

async function request(base: string, path: string, init: RequestInit, timeoutMs: number | null): Promise<unknown> {
  const controller = new AbortController();
  const timer = timeoutMs === null ? null : setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } catch {
    // The browser hides the reason (refused, timed out, blocked by the printer's origin list), so all three are named.
    throw new PrinterError(
      `No answer from ${base}. Check the address, that the printer is on, and that this computer is on the same network.`,
    );
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON: whatever answered at this address is not Moonraker.
    if (response.ok) throw new PrinterError(`${base} answered, but not like a printer. Check the address.`);
  }
  if (!response.ok) {
    const message = (body as ErrorBody | null)?.error?.message;
    throw new PrinterError(
      typeof message === 'string' && message !== ''
        ? `The printer refused: ${message}`
        : `The printer answered with error ${response.status}.`,
    );
  }
  return body;
}

/** Moonraker wraps every JSON answer except an upload's in `{ "result": … }`. */
function resultOf(body: unknown, base: string): Record<string, unknown> {
  const result = (body as { result?: unknown } | null)?.result;
  if (typeof result !== 'object' || result === null) {
    throw new PrinterError(`${base} answered, but not like a printer. Check the address.`);
  }
  return result as Record<string, unknown>;
}

export interface PrinterInfo {
  /** Klipper's state: "ready", "startup", "shutdown" or "error". */
  state: string;
  stateMessage: string;
  softwareVersion: string;
  /** True when the Hush macro pack (`firmware/hush.cfg`) is loaded. */
  macros: boolean;
}

/** One round trip that says whether this is a printer, whether Klipper is up, and whether the macros are there. */
export async function printerInfo(base: string): Promise<PrinterInfo> {
  const info = resultOf(await request(base, '/printer/info', { method: 'GET' }, REQUEST_TIMEOUT_MS), base);
  const state = typeof info['state'] === 'string' ? info['state'] : 'unknown';
  let macros = false;
  // Klipper only lists its objects once it is ready.
  if (state === 'ready') {
    const list = resultOf(await request(base, '/printer/objects/list', { method: 'GET' }, REQUEST_TIMEOUT_MS), base);
    const objects: unknown[] = Array.isArray(list['objects']) ? list['objects'] : [];
    // Klipper keeps the section name as written in the config file, so the case is not fixed.
    macros = objects.some((name) => typeof name === 'string' && name.toLowerCase() === 'gcode_macro hush');
  }
  return {
    state,
    stateMessage: typeof info['state_message'] === 'string' ? info['state_message'] : '',
    softwareVersion: typeof info['software_version'] === 'string' ? info['software_version'] : '',
    macros,
  };
}

interface StoreEntry {
  message: string;
  time: number;
  type: string;
}

async function gcodeStore(base: string, count: number): Promise<StoreEntry[]> {
  const result = resultOf(await request(base, `/server/gcode_store?count=${count}`, { method: 'GET' }, REQUEST_TIMEOUT_MS), base);
  const entries = Array.isArray(result['gcode_store']) ? result['gcode_store'] : [];
  return entries.filter(
    (entry): entry is StoreEntry =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as StoreEntry).message === 'string' &&
      typeof (entry as StoreEntry).time === 'number' &&
      typeof (entry as StoreEntry).type === 'string',
  );
}

/**
 * What the printer said after a given moment, one line per item. Klipper prefixes the
 * lines of a macro's answer with "// "; that is console furniture and is dropped.
 */
export function answersSince(entries: ReadonlyArray<StoreEntry>, since: number): string[] {
  return entries
    .filter((entry) => entry.type === 'response' && entry.time > since)
    .flatMap((entry) => entry.message.split('\n'))
    .map((line) => line.replace(/^\/\/ ?/, '').trim())
    .filter((line) => line !== '');
}

/** How far back to look for the answer to one command. A status report is under ten lines. */
const ANSWER_WINDOW = 30;

/**
 * Run one console command and return what the printer printed in answer. The answer does
 * not come back with the call, so the printer's console history is read before and after.
 */
export async function runCommand(base: string, script: string): Promise<string[]> {
  const before = await gcodeStore(base, 1);
  const since = before[before.length - 1]?.time ?? 0;
  await request(base, `/printer/gcode/script?script=${encodeURIComponent(script)}`, { method: 'POST' }, REQUEST_TIMEOUT_MS);
  return answersSince(await gcodeStore(base, ANSWER_WINDOW), since);
}

/**
 * Put a plain G-code file in the printer's print folder without starting it. Starting is
 * left to the touchscreen on purpose: a print started over this interface gets no
 * filament-to-toolhead mapping (Snapmaker forum, topic 43291).
 */
export async function uploadGcode(base: string, body: Blob, fileName: string): Promise<string> {
  const form = new FormData();
  form.append('root', 'gcodes');
  form.append('print', 'false');
  form.append('file', body, fileName);
  // No time limit: a large file over Wi-Fi can take minutes.
  const answer = (await request(base, '/server/files/upload', { method: 'POST', body: form }, null)) as {
    item?: { path?: unknown };
    print_started?: unknown;
  } | null;
  const path = answer?.item?.path;
  if (typeof path !== 'string' || path === '') {
    throw new PrinterError(`${base} took the file but did not say where it put it. Look for ${fileName} on the printer.`);
  }
  if (answer?.print_started === true) {
    throw new PrinterError('The printer started this file by itself, which Hush did not ask for. Check the printer now.');
  }
  return path;
}
