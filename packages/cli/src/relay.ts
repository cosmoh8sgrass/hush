import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { posix } from 'node:path';
import { finished } from 'node:stream/promises';
import { reasonFor } from './errors.js';
import { isLocalName, isOwnPage, jsonOf } from './own-page.js';
import { RelayPanel, isPress } from './relay-panel.js';
import type { PassedNote } from './relay-panel.js';

/**
 * A print host for the slicer: the few requests OrcaSlicer makes of a printer, answered here, with
 * the file made quiet on its way through.
 *
 * What the slicer sends was read in its source (OrcaSlicer 2.4.2, src/slic3r/Utils):
 *   OctoPrint.cpp, host type "Octo/Klipper"
 *     GET  /api/version          wants `api`, and `text` that starts with "OctoPrint"
 *     POST /api/files/local      multipart `print` ("true" or "false"), `path`, `file`, `plateindex` for a 3MF
 *   Moonraker.cpp, host type "Moonraker"
 *     GET  /server/info          wants `result.klippy_state`
 *     GET  /server/files/roots   wants a root it may write to
 *     POST /server/files/upload  multipart `root`, `file`, `plateindex`; reads `result.item.path`
 *     POST /printer/print/start  JSON `{ "filename": … }`, only when a start was asked for
 *   SnapmakerPrinterAgent.cpp, "Sync filaments" with either host type
 *     GET  /printer/objects/query?print_task_config&filament_detect   what is loaded, from the printer itself
 * An error's body is shown to the owner as it is, so it is one plain sentence and not JSON.
 */

export interface Incoming {
  fileName: string;
  /** Folder on the printer, '' for the top one. */
  folder: string;
  bytes: Uint8Array;
  /** Plate of a `.gcode.3mf` the slicer means, from 1. */
  plate: string | undefined;
}

export interface PassedOn {
  /** Path in the printer's `gcodes` folder. */
  path: string;
  bytes: number;
  /** One line about what happened to it. */
  summary: string;
}

export interface RelayEnd {
  /** The printer's address, without a slash at its end. */
  printer: string;
  /** One sentence for the page: how files are made quiet. */
  how: string;
  /** The state the printer says it is in. Throws when it cannot be reached. */
  greet: () => Promise<string>;
  /** Make the file quiet and upload it. Throws one plain sentence when that cannot be done. */
  passOn: (file: Incoming) => Promise<PassedOn>;
  /** Null when this relay never starts a print. */
  start: ((path: string) => Promise<void>) | null;
  say: (line: string) => void;
}

/** A refusal with the status it is answered with. */
class Answer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Shown on the status page; older ones are in the terminal. */
const REMEMBERED = 20;

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }).end(text);
}

/**
 * A browser adds `Origin` to every request that a page makes with POST, and a slicer adds none.
 * Without this check, any web page the owner visits could send files to the printer through the relay.
 */
function refusePages(request: IncomingMessage): void {
  if (request.headers.origin !== undefined || request.headers['sec-fetch-site'] !== undefined) {
    throw new Answer(403, 'The Hush relay takes files from a slicer, not from a web page.');
  }
}

function refuseOtherNames(request: IncomingMessage): void {
  if (!isLocalName(request)) throw new Answer(403, `The Hush relay does not answer to the name ${request.headers.host}. Use this computer's address.`);
}

/** The whole upload is held in memory. A print of days is about 300 MB. */
const MOST_BYTES = 1024 ** 3;

async function bodyOf(request: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  const tooMuch = (bytes: number): void => {
    if (bytes > MOST_BYTES) throw new Answer(413, 'The Hush relay takes files of up to 1 GB.');
  };
  tooMuch(Number(request.headers['content-length'] ?? 0));
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of request) {
    parts.push(part as Buffer);
    tooMuch((bytes += (part as Buffer).length));
  }
  return new Uint8Array(Buffer.concat(parts));
}

/** An upload that is turned away is read to its end for this long, in milliseconds. */
const PATIENCE = 60_000;

/** The slicer itself gives up after ten seconds. */
const LOOK_MS = 8000;

/** A sender that is still writing when the connection closes reports a broken line, and its owner never sees the reason. */
async function heardOut(request: IncomingMessage): Promise<void> {
  request.resume();
  await finished(request, { signal: AbortSignal.timeout(PATIENCE) }).catch(() => undefined);
}

async function uploadOf(request: IncomingMessage): Promise<Incoming & { start: boolean }> {
  const type = request.headers['content-type'] ?? '';
  if (!type.startsWith('multipart/form-data')) throw new Answer(400, 'This is not an upload: the request carries no form with a file.');
  const body = await bodyOf(request);
  let form: FormData;
  try {
    form = await new Response(body, { headers: { 'Content-Type': type } }).formData();
  } catch {
    throw new Answer(400, 'The upload could not be read. Send the file again.');
  }
  const file = form.get('file');
  if (!(file instanceof Blob) || !('name' in file)) throw new Answer(400, 'The upload has no file in it.');
  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  // The name may come with folders in it, and with backslashes from Windows.
  const given = posix.normalize(`/${text('path')}/${String(file.name)}`.replaceAll('\\', '/'));
  const fileName = posix.basename(given);
  const folder = posix.dirname(given).replace(/^\//, '');
  const plate = text('plateindex');
  return { fileName, folder, bytes: new Uint8Array(await file.arrayBuffer()), plate: plate === '' ? undefined : plate, start: text('print') === 'true' };
}

export function relayServer(end: RelayEnd): Server {
  const recent: PassedNote[] = [];
  const panel = new RelayPanel(end.printer, end.how);
  /** What the slicer may ask to start: the files that went through here, by the names it knows them under. */
  const passed = new Map<string, string>();
  let line: Promise<unknown> = Promise.resolve();
  const note = (text: string): void => {
    recent.unshift({ at: new Date(), text });
    recent.length = Math.min(recent.length, REMEMBERED);
    end.say(text);
  };

  const start = async (path: string): Promise<void> => {
    if (end.start === null) {
      note(`${path}: the slicer asked to start it, and this relay does not start prints. Start it on the touchscreen.`);
      return;
    }
    try {
      await end.start(path);
    } catch (error) {
      throw new Answer(409, `${path} is on the printer, but it did not start. ${reasonFor(error)}`);
    }
    note(`${path}: started, because the slicer asked for it. Check that each colour is on the toolhead the file expects.`);
  };

  const upload = async (request: IncomingMessage): Promise<{ result: PassedOn; started: boolean }> => {
    refusePages(request);
    const { start: wanted, ...file } = await uploadOf(request);
    // One at a time: the work fills a processor core, and two uploads of one name must not cross.
    const turn = line.then(() => end.passOn(file));
    line = turn.catch(() => undefined);
    const result = await turn.catch((error: unknown) => {
      const reason = reasonFor(error);
      const name = `${file.fileName}: `;
      throw new Answer(422, `Hush did not pass ${file.fileName} on. ${reason.startsWith(name) ? reason.slice(name.length) : reason}`);
    });
    passed.set(posix.join(file.folder, file.fileName), result.path);
    passed.set(result.path, result.path);
    note(result.summary);
    if (wanted) await start(result.path);
    return { result, started: wanted && end.start !== null };
  };

  /** What the printer says of itself, as it says it. Only ever read: nothing the relay is asked here changes anything. */
  const look = async (path: string, response: ServerResponse): Promise<void> => {
    let said: Response;
    try {
      said = await fetch(`${end.printer}${path}`, { signal: AbortSignal.timeout(LOOK_MS) });
    } catch {
      throw new Answer(502, `No printer answered at ${end.printer}.`);
    }
    const bytes = Buffer.from(await said.arrayBuffer());
    response.writeHead(said.status, { 'Content-Type': said.headers.get('content-type') ?? 'application/json', 'Content-Length': bytes.length }).end(bytes);
  };

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    refuseOtherNames(request);
    const { pathname, search } = new URL(request.url ?? '/', 'http://relay');
    switch (`${request.method} ${pathname}`) {
      case 'GET /': {
        const text = panel.page(recent);
        // An older copy of the page would not know the buttons of a newer relay. Inside a frame of another page, a
        // press meant for that page could land on a button of this one.
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }).end(text);
        return;
      }
      case 'GET /hush/panel':
        if (!isOwnPage(request)) throw new Answer(403, 'Only the page of the Hush relay may ask this.');
        return sendJson(response, 200, await panel.parts(recent));
      case 'POST /hush/panel': {
        if (!isOwnPage(request)) throw new Answer(403, 'Only the page of the Hush relay may ask this.');
        const { press } = await jsonOf(request);
        if (!isPress(press)) throw new Answer(400, 'The Hush relay does not know that button.');
        return sendJson(response, 200, await panel.press(press, recent));
      }
      case 'GET /printer/objects/query':
        return look(`${pathname}${search}`, response);
      case 'GET /api/version':
        await end.greet();
        return sendJson(response, 200, { server: '1.5.0', api: '0.1', text: 'OctoPrint (Hush relay)' });
      case 'GET /server/info':
      case 'GET /printer/info': {
        const state = await end.greet();
        return sendJson(response, 200, { result: { klippy_state: state, state, state_message: 'Hush relay' } });
      }
      case 'GET /server/files/roots':
        return sendJson(response, 200, { result: [{ name: 'gcodes', path: 'gcodes', permissions: 'rw' }] });
      case 'POST /api/files/local': {
        const { result } = await upload(request);
        const name = posix.basename(result.path);
        return sendJson(response, 201, { done: true, files: { local: { name, path: result.path, origin: 'local' } } });
      }
      case 'POST /server/files/upload': {
        const { result, started } = await upload(request);
        // Moonraker answers an upload without `result`, OrcaSlicer looks for it inside `result`: it gets both.
        const item = { path: result.path, root: 'gcodes', size: result.bytes };
        return sendJson(response, 201, { item, print_started: started, print_queued: false, action: 'create_file', result: { item, print_started: started } });
      }
      case 'POST /printer/print/start': {
        refusePages(request);
        const body = await bodyOf(request);
        let filename: unknown;
        try {
          filename = (JSON.parse(Buffer.from(body).toString()) as { filename?: unknown }).filename;
        } catch {
          throw new Answer(400, 'The request to start names no file.');
        }
        const path = typeof filename === 'string' ? passed.get(filename) : undefined;
        if (path === undefined) throw new Answer(404, 'The Hush relay starts only files that it passed on itself.');
        await start(path);
        return sendJson(response, 200, { result: 'ok' });
      }
      default:
        throw new Answer(404, 'The Hush relay only takes files from a slicer.');
    }
  };

  const server = createServer((request, response) => {
    answer(request, response).catch(async (error: unknown) => {
      const status = error instanceof Answer ? error.status : 502;
      const text = error instanceof Answer ? error.message : reasonFor(error);
      // The page and the slicer's questions show their own troubles. The list is about files.
      if (status !== 404 && request.method === 'POST' && !request.url?.startsWith('/hush/')) note(text);
      await heardOut(request);
      // After an upload that took longer than that, the connection cannot be used again.
      if (!response.headersSent) response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      response.end(text);
    });
  });
  // A large print over a slow home network takes longer than Node's five minutes.
  server.requestTimeout = 30 * 60_000;
  return server;
}
