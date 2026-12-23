/**
 * The few calls Hush makes to the printer. Every endpoint here was read in
 * Snapmaker's Moonraker fork (github.com/Snapmaker/u1-moonraker, firmware 2.2.0):
 *
 *   GET  /printer/info, /printer/objects/list   klippy_apis.py, served by Klipper's webhooks.py
 *   POST /printer/gcode/script?script=…         the same
 *   GET  /server/gcode_store?count=…            components/data_store.py
 *   POST /server/files/upload                   components/application.py, multipart `file`, `root`, `path`, `print`
 *   GET  /server/files/roots, /directory        components/file_manager/file_manager.py
 *   GET, DELETE /server/files/config/…          the same
 *   POST /printer/restart                       klippy_apis.py, Klipper's RESTART
 *   GET  /server/files/list, /metadata, /gcodes/…  file_manager.py, for the files that are on the printer
 *
 * test/live runs all of it against Snapmaker's Klipper and Moonraker, live, in Docker. None of it
 * has been run against a real printer yet; the UI says so wherever it is used.
 */

/** Moonraker's own port. The LAN probe in the project notes found it open on a stock U1. */
const MOONRAKER_PORT = 7125;
const REQUEST_TIMEOUT_MS = 8000;

/** A failure the owner can act on. The message is shown as it is. */
export class PrinterError extends Error {
  /** The HTTP status when the printer answered with an error, null when it did not answer at all. */
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'PrinterError';
    this.status = status;
  }
}

export function noAnswer(base: string): PrinterError {
  // A browser hides the reason (refused, timed out, blocked by the printer's origin list), so all three are named.
  return new PrinterError(
    `No answer from ${base}. Check the address, that the printer is on, and that this computer is on the same network.`,
  );
}

/** The printer took the request and did not answer it in time. */
class LateAnswer extends PrinterError {}

/** The printer has the command, and is still on one before it that takes long. It does it after that one. */
export class PrinterBusy extends PrinterError {
  constructor(message = 'The printer is in the middle of a long step, for example heating up. It has the command and carries it out when that step is done.') {
    super(message);
    this.name = 'PrinterBusy';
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
    throw controller.signal.aborted ? new LateAnswer(noAnswer(base).message) : noAnswer(base);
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
        ? `The printer refused: ${plainMessage(message)}`
        : `The printer answered with error ${response.status}.`,
      response.status,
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

/** What a GET answers, taken out of Moonraker's wrapper. The caller checks what is in it. */
export async function getResult(base: string, path: string): Promise<unknown> {
  const body = (await request(base, path, { method: 'GET', cache: 'no-store' }, REQUEST_TIMEOUT_MS)) as { result?: unknown } | null;
  if (body?.result === undefined || body.result === null) throw new PrinterError(`${base} answered, but not like a printer. Check the address.`);
  return body.result;
}

export interface PrinterInfo {
  /** Klipper's state: "ready", "startup", "shutdown" or "error". */
  state: string;
  stateMessage: string;
  softwareVersion: string;
  /** Full path on the printer of the config file Klipper loaded. */
  configFile: string;
  /** True when the Hush macro pack (`firmware/hush.cfg`) is loaded. */
  macros: boolean;
}

/**
 * Snapmaker's Klipper puts its errors in JSON (`{"coded": "0003-…", "msg": "…"}`) and adds advice
 * for somebody at a console. Only the message itself is of use here.
 */
export function plainMessage(text: string): string {
  const first = text.split('\n')[0] as string;
  try {
    const message = (JSON.parse(first) as { msg?: unknown }).msg;
    if (typeof message === 'string') return message;
  } catch {
    // Plain text, as from Klipper itself.
  }
  return first;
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
    stateMessage: typeof info['state_message'] === 'string' ? plainMessage(info['state_message']) : '',
    softwareVersion: typeof info['software_version'] === 'string' ? info['software_version'] : '',
    configFile: typeof info['config_file'] === 'string' ? info['config_file'] : '',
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
  try {
    await request(base, `/printer/gcode/script?script=${encodeURIComponent(script)}`, { method: 'POST' }, REQUEST_TIMEOUT_MS);
  } catch (error) {
    // Its console history came a moment ago, so it is there. Klipper runs one line at a time, and Moonraker has queued this one.
    throw error instanceof LateAnswer ? new PrinterBusy() : error;
  }
  return answersSince(await gcodeStore(base, ANSWER_WINDOW), since);
}

/** A command that only asks. When a busy printer comes to it later, nothing changes. */
export async function askCommand(base: string, script: string): Promise<string[]> {
  try {
    return await runCommand(base, script);
  } catch (error) {
    throw error instanceof PrinterBusy
      ? new PrinterBusy('The printer is in the middle of a long step, for example heating up, and answers when that is done. Nothing was changed. Try again then.')
      : error;
  }
}

/** Klipper status objects, by name. An object the printer does not have is left out of the answer. */
export async function queryObjects(base: string, names: readonly string[]): Promise<Record<string, Record<string, unknown>>> {
  const query = names.map((name) => encodeURIComponent(name)).join('&');
  const result = resultOf(await request(base, `/printer/objects/query?${query}`, { method: 'GET' }, REQUEST_TIMEOUT_MS), base);
  return (result['status'] ?? {}) as Record<string, Record<string, unknown>>;
}

export interface ConfigFolder {
  /** Where the folder is on the printer. */
  path: string;
  writable: boolean;
}

export async function configFolder(base: string): Promise<ConfigFolder> {
  const body = (await request(base, '/server/files/roots', { method: 'GET' }, REQUEST_TIMEOUT_MS)) as { result?: unknown } | null;
  const roots = Array.isArray(body?.result) ? (body.result as Array<Record<string, unknown>>) : [];
  const config = roots.find((root) => root['name'] === 'config');
  if (!config || typeof config['path'] !== 'string') throw new PrinterError(`${base} does not show a configuration folder.`);
  return { path: config['path'], writable: String(config['permissions']).includes('w') };
}

/** Whether a folder below the configuration folder exists. */
export async function hasConfigFolder(base: string, path: string): Promise<boolean> {
  try {
    await request(base, `/server/files/directory?path=${encodeURIComponent(`config/${path}`)}`, { method: 'GET' }, REQUEST_TIMEOUT_MS);
    return true;
  } catch (error) {
    if (error instanceof PrinterError && error.status !== null) return false;
    throw error;
  }
}

const filePath = (path: string): string => `/server/files/config/${path.split('/').map(encodeURIComponent).join('/')}`;

/** The text of a config file, or null when there is no such file. */
export async function readConfig(base: string, path: string): Promise<string | null> {
  let response: Response;
  try {
    // Without this a browser may answer from its cache, and Hush would edit an old copy.
    response = await fetch(`${base}${filePath(path)}`, { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw noAnswer(base);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new PrinterError(`The printer did not hand out ${path} (error ${response.status}).`, response.status);
  return response.text();
}

export async function writeConfig(base: string, path: string, text: string): Promise<void> {
  const cut = path.lastIndexOf('/');
  const form = new FormData();
  form.append('root', 'config');
  if (cut > 0) form.append('path', path.slice(0, cut));
  form.append('file', new Blob([text], { type: 'text/plain' }), path.slice(cut + 1));
  await request(base, '/server/files/upload', { method: 'POST', body: form }, 30_000);
}

export async function deleteConfig(base: string, path: string): Promise<void> {
  await request(base, filePath(path), { method: 'DELETE' }, REQUEST_TIMEOUT_MS);
}

/** Ask Klipper to read its configuration again. The call returns once the old instance is gone. */
export async function restartKlipper(base: string): Promise<void> {
  await request(base, '/printer/restart', { method: 'POST' }, 30_000);
}

/**
 * Put a plain G-code file in the printer's print folder without starting it. Starting is
 * left to the touchscreen on purpose: a print started over this interface gets no
 * filament-to-toolhead mapping (Snapmaker forum, topic 43291).
 */
export async function uploadGcode(base: string, body: Blob, fileName: string, folder = ''): Promise<string> {
  const form = new FormData();
  form.append('root', 'gcodes');
  if (folder !== '') form.append('path', folder);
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
