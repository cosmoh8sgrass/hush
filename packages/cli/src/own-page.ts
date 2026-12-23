import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { UsageError, reasonFor } from './errors.js';
import { findPrinters } from './network.js';
import type { Range } from './network.js';
import { allPrinters, usualPrinter } from './printers.js';
import { PRINTER_PREFIX, readSettings, settingOf, writeSettings } from './settings.js';

/**
 * What the page that `hush ui` serves may ask of it, under `/hush/`: the few things a browser
 * cannot do by itself. The page works without them, for a copy that is served by something else.
 */

/**
 * A web page can make its own name point at this computer and then ask as if it were our page.
 * Such a request carries that name, so only addresses and names of a home network pass.
 */
export function isLocalName(request: IncomingMessage): boolean {
  const host = (request.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return isIP(host) !== 0 || host === 'localhost' || !host.includes('.') || /\.(local|lan|home|internal|home\.arpa)$/.test(host);
}

/** The page adds this. Another site's page cannot: a browser first asks the server whether it may, and this one never says yes. */
const MARK = 'x-hush-page';

export function isOwnPage(request: IncomingMessage): boolean {
  const { origin, host } = request.headers;
  return isLocalName(request) && request.headers[MARK] !== undefined && (origin === undefined || origin === `http://${host}`);
}

const TOO_LONG = 100_000;

export async function jsonOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const part of request) {
    text += String(part);
    if (text.length > TOO_LONG) throw new UsageError('That is too long.');
  }
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data === 'object' && data !== null) return data as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new UsageError('That is not what the Hush page sends.');
}

function printers(): { printers: ReturnType<typeof allPrinters>; usual: string | null } {
  const settings = readSettings();
  const all = allPrinters(settings);
  const several = settings['printer'] === undefined && all.length > 1;
  return { printers: all, usual: several ? null : (usualPrinter(settings) ?? null) };
}

/** Keep a printer in the owner's settings, where the command line finds it too. Without a name it becomes the usual one. */
function keepPrinter({ name, address }: Record<string, unknown>): void {
  if (typeof address !== 'string' || typeof name !== 'string') throw new UsageError('A printer needs an address.');
  const key = name.trim() === '' ? 'printer' : `${PRINTER_PREFIX}${name.trim().toLowerCase()}`;
  settingOf(key)?.check(address, key);
  writeSettings({ ...readSettings(), [key]: address });
}

/** What `hush ui` was started with. */
export interface OwnPage {
  /** Where "Find my printer" looks. Asked when it is pressed: a laptop may have changed networks. */
  ranges: () => Range[];
}

type Answerer = (request: IncomingMessage, own: OwnPage) => unknown;

/** Two searches at once would only slow each other down. */
let search: Promise<unknown> | null = null;

const ANSWERS: Readonly<Record<string, Answerer>> = {
  'GET /hush/printers': printers,
  'POST /hush/printers': async (request) => {
    keepPrinter(await jsonOf(request));
    return printers();
  },
  'POST /hush/find': (_request, { ranges }) => {
    search ??= (async () => {
      const looked = ranges();
      return { looked: looked.map(({ text }) => text), found: await findPrinters(looked) };
    })().finally(() => (search = null));
    return search;
  },
};

export async function answerOwnPage(request: IncomingMessage, response: ServerResponse, path: string, own: OwnPage): Promise<void> {
  const send = (status: number, body: unknown): void => {
    const text = JSON.stringify(body);
    response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', Connection: 'close' }).end(text);
  };
  if (!isOwnPage(request)) return send(403, { error: 'Only the page that Hush serves may ask this.' });
  const answer = ANSWERS[`${request.method} ${path}`];
  if (answer === undefined) return send(404, { error: 'This Hush does not know that.' });
  try {
    send(200, await answer(request, own));
  } catch (error) {
    send(400, { error: reasonFor(error) });
  }
}
