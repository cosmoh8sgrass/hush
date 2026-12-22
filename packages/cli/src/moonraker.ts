import { RefusedError, UsageError } from './errors.js';

/** Moonraker's port on the U1 (`lava/moonraker.conf` in Snapmaker's u1-moonraker: `port: 7125`). */
const MOONRAKER_PORT = 7125;

/** Long enough for a slow Wi-Fi link to answer a small request, short enough that a wrong address fails soon. */
const HELLO_TIMEOUT_MS = 8000;

export interface Uploaded {
  /** Address the file went to, e.g. "http://192.168.1.50:7125". */
  printer: string;
  /** Path of the file in the printer's `gcodes` folder, as the printer reported it. */
  path: string;
  bytes: number;
  /** The printer's own answer to "was a print started": Hush never asks for one. */
  printStarted: boolean;
}

/**
 * The printer's base address. A bare host or IP gets `http://` and Moonraker's port;
 * anything with a scheme is used as written.
 */
export function printerUrl(address: string): URL {
  const text = address.trim();
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  let url: URL;
  try {
    url = new URL(full);
  } catch {
    throw new UsageError(`"${address}" is not a printer address. Use its IP address, for example 192.168.1.50.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UsageError(`"${address}" is not a printer address. Use its IP address, for example 192.168.1.50.`);
  }
  if (full !== text && url.port === '') url.port = String(MOONRAKER_PORT);
  url.pathname = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  url.search = '';
  url.hash = '';
  return url;
}

export function shownUrl(base: URL): string {
  return base.href.replace(/\/$/, '');
}

function unreachable(base: URL): RefusedError {
  return new RefusedError(
    `No printer answered at ${shownUrl(base)}. Check the address, and that this computer and the printer are on the same network.`,
  );
}

/** The message Moonraker puts in an error answer, or the status line when the body is something else. */
async function serverMessage(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } }).error?.message;
    if (typeof message === 'string' && message !== '') return message;
  } catch {
    // Not JSON: a proxy or another kind of server answered.
  }
  return `HTTP ${response.status} ${response.statusText}`.trim();
}

/** Ask for the printer before anything is sent to it, and say what state it is in. Throws one plain sentence when it is not there. */
export async function greet(base: URL): Promise<string> {
  let hello: Response;
  try {
    hello = await fetch(new URL('server/info', base), { signal: AbortSignal.timeout(HELLO_TIMEOUT_MS) });
  } catch {
    throw unreachable(base);
  }
  if (hello.status === 401) {
    throw new RefusedError(
      `The printer at ${shownUrl(base)} asked for an API key. It only skips that for computers on its own home network; Hush does not send keys.`,
    );
  }
  let info: { result?: { klippy_state?: unknown } } | null = null;
  try {
    info = hello.ok ? ((await hello.json()) as { result?: { klippy_state?: unknown } }) : null;
  } catch {
    info = null;
  }
  if (!info || typeof info.result !== 'object' || info.result === null) {
    throw new RefusedError(`${shownUrl(base)} answered, but not the way the printer's Moonraker service does. Check the address.`);
  }
  return typeof info.result.klippy_state === 'string' ? info.result.klippy_state : 'unknown';
}

/**
 * Upload a G-code file to the printer's `gcodes` folder over Moonraker's HTTP API
 * (`POST /server/files/upload`), into a folder in it if one is named. The request never asks the
 * printer to start the print.
 */
export async function uploadGcode(base: URL, fileName: string, gcode: Uint8Array, folder = ''): Promise<Uploaded> {
  await greet(base);
  const form = new FormData();
  form.append('root', 'gcodes');
  if (folder !== '') form.append('path', folder);
  form.append('file', new Blob([gcode.slice()]), fileName);
  let response: Response;
  try {
    response = await fetch(new URL('server/files/upload', base), { method: 'POST', body: form });
  } catch {
    throw new RefusedError(`The upload to ${shownUrl(base)} broke off. Check the network and try again.`);
  }
  if (!response.ok) {
    throw new RefusedError(`The printer at ${shownUrl(base)} refused the file: ${await serverMessage(response)}.`);
  }
  let answer: { item?: { path?: unknown; size?: unknown }; print_started?: unknown } | null;
  try {
    answer = (await response.json()) as typeof answer;
  } catch {
    answer = null;
  }
  const item = answer?.item;
  if (!item || typeof item.path !== 'string' || typeof item.size !== 'number') {
    throw new RefusedError(
      `The printer at ${shownUrl(base)} took the request but did not answer the way Moonraker does, so Hush cannot confirm the upload. Look for the file on the printer.`,
    );
  }
  return { printer: shownUrl(base), path: item.path, bytes: item.size, printStarted: answer?.print_started === true };
}

/**
 * Start a file that is on the printer (`POST /printer/print/start`). Only `hush relay` does this,
 * and only when the slicer asked for it. The printer decides, and its reason is passed on.
 *
 * Snapmaker's Moonraker answers a start it turns down with status 200 and the refusal inside
 * (`klippy_apis.py`, `_gcode_start_print`), so only its "ok" counts as started.
 */
export async function startPrint(base: URL, path: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(new URL('printer/print/start', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: path }),
    });
  } catch {
    throw new RefusedError(`The printer at ${shownUrl(base)} did not answer the request to start. Look at its screen.`);
  }
  if (!response.ok) throw new RefusedError(`The printer did not start it: ${await serverMessage(response)}`);
  const { result } = ((await response.json().catch(() => null)) ?? {}) as { result?: unknown };
  if (result === 'ok') return;
  const message = (result as { message?: unknown } | undefined)?.message;
  throw new RefusedError(`The printer did not start it: ${typeof message === 'string' ? message : 'it did not say why. Look at its screen.'}`);
}
