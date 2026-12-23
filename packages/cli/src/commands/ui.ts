import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseArgs } from '../args.js';
import { RefusedError, UsageError } from '../errors.js';
import { rangesFrom } from './find.js';
import { answerOwnPage } from '../own-page.js';
import { serve } from '../serve.js';
import { loadWebAssets } from '../web-assets.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['no-open', 'lan'], values: ['port', 'network'] } as const;

const DEFAULT_PORT = 4874;

/** Cloudflare's headers file in the web build. It is configuration, not a page, and is never served. */
const HEADERS_FILE = '_headers';

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8',
  png: 'image/png',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  '3mf': 'model/3mf',
  zip: 'application/zip',
};

interface HeaderRule {
  /** Path prefix the rule covers: "/" for `/*`, "/assets/" for `/assets/*`. */
  prefix: string;
  headers: Array<[string, string]>;
}

/** Read the `_headers` file of the web build: a path pattern, then indented `Name: value` lines. */
export function parseHeaderRules(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = { prefix: line.trim().replace(/\*$/, ''), headers: [] };
      rules.push(current);
      continue;
    }
    const colon = line.indexOf(':');
    if (current && colon > 0) current.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return rules;
}

/**
 * The hosted page may only fetch from its own origin (`connect-src 'self'`), which is what lets
 * it promise that a print file never leaves the browser. The copy served at home may talk to
 * the printer, whose own access list admits pages from localhost and from addresses of the home
 * network, so here the same policy is sent with that one directive opened to plain HTTP.
 */
export function localPolicy(hosted: string): string {
  const directives = hosted
    .split(';')
    .map((directive) => directive.trim())
    .filter((directive) => directive !== '' && !directive.startsWith('connect-src'));
  directives.push("connect-src 'self' http:");
  return directives.join('; ');
}

function headersFor(path: string, rules: readonly HeaderRule[]): Map<string, string> {
  const headers = new Map<string, string>();
  for (const rule of rules) {
    if (!path.startsWith(rule.prefix)) continue;
    for (const [name, value] of rule.headers) {
      headers.set(name, name.toLowerCase() === 'content-security-policy' ? localPolicy(value) : value);
    }
  }
  return headers;
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  // No browser, or no desktop at all: the address is printed, so the owner can open it by hand.
  spawn(command as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => undefined).unref();
}

export function uiCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length > 0) throw new UsageError('hush ui takes no file: hush ui [--port N] [--lan]');
  const portText = args.values.get('port');
  const port = portText === undefined ? DEFAULT_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError(`--port "${portText}" is not a port number between 1 and 65535.`);

  const network = args.values.get('network');
  // A mistake in it is said now, not when the button is pressed.
  if (network !== undefined) rangesFrom(network);

  const assets = loadWebAssets();
  const headerText = assets.get(HEADERS_FILE);
  if (headerText === undefined) throw new RefusedError('The web build has no _headers file, so Hush cannot tell which security policy to send. Build the web app again.');
  const rules = parseHeaderRules(new TextDecoder().decode(headerText));
  if (!rules.some((rule) => rule.headers.some(([name]) => name.toLowerCase() === 'content-security-policy'))) {
    throw new RefusedError('The _headers file of the web build sets no Content-Security-Policy. Build the web app again.');
  }
  // A browser applies a policy in the page as well as the header, so an older build's
  // `connect-src 'none'` in index.html would still keep the page away from the printer.
  const index = assets.get('index.html');
  if (index === undefined || /<meta[^>]+http-equiv\s*=\s*["']?content-security-policy/i.test(new TextDecoder().decode(index))) {
    throw new RefusedError('This web build is older than the command line tool: its page blocks the printer. Build the web app again.');
  }

  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    } catch {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad request\n');
      return;
    }
    if (path.startsWith('/hush/')) {
      void answerOwnPage(request, response, path, { ranges: () => rangesFrom(network) });
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    // Files are looked up by name in memory, never on disk, so no path can reach outside the build.
    const name = path === '/' ? 'index.html' : path.slice(1);
    const body = name === HEADERS_FILE ? undefined : assets.get(name);
    if (body === undefined) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found\n');
      return;
    }
    const headers = headersFor(path, rules);
    headers.set('Content-Type', TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream');
    headers.set('Content-Length', String(body.byteLength));
    response.writeHead(200, Object.fromEntries(headers));
    response.end(request.method === 'HEAD' ? undefined : body);
  };

  const lan = args.flags.has('lan');
  return serve(createServer(handle), {
    command: 'ui',
    port,
    lan,
    opened: (open, others) => {
      const url = `http://localhost:${open}`;
      if (lan) {
        // By number: the printer turns away a page that was opened by a name with a port behind it.
        printOut(`Hush is open to your whole network at ${others.map((host) => `http://${host}:${open}`).join(' or ')}. Open it by this number address, also on your phone.\n`);
        printOut('Anyone in your network can open it, and change which printers it knows. Press Ctrl+C to stop.\n');
      } else {
        printOut(`Hush is open at ${url} (this computer only). Press Ctrl+C to stop.\n`);
      }
      if (!args.flags.has('no-open')) openBrowser(url);
    },
  });
}
