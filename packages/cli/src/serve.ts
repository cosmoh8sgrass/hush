import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { stillAlive } from './alive.js';
import { EXIT, RefusedError } from './errors.js';

/** The owner pressed Ctrl+C, or whatever runs Hush in the background asks it to end. Without this, a container is killed after ten seconds. */
export function onStop(stop: () => void): void {
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

/** Docker and Podman each leave a file in every container. */
export const inContainer = (): boolean => existsSync('/.dockerenv') || existsSync('/run/.containerenv');

/** Addresses of this computer in the home network. A container knows only those of its own small network. */
function ownAddresses(): string[] {
  if (inContainer()) return ['<address of this server>'];
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((one) => one.family === 'IPv4' && !one.internal)
    .map((one) => one.address);
}

/**
 * Quiet hours go by this computer's clock, and a container's is at UTC until it is told the time
 * zone. That would put the night at the wrong hours, so it is said at the start.
 */
export function clockNote(): string[] {
  if (!inContainer()) return [];
  // Node has no name for a zone it does not know, although the type says otherwise, and counts in UTC.
  const zone = (Intl.DateTimeFormat().resolvedOptions().timeZone as string | undefined) ?? 'UTC';
  const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const asked = process.env['TZ'] ?? '';
  if (zone === 'UTC' && !/^(etc\/)?(utc|gmt)$/i.test(asked)) {
    return [`Note: it is ${time} on the clock of this container${asked === '' ? ', which has no time zone set' : `, because it does not know the time zone "${asked}"`}. Quiet hours go by this clock. Set TZ, for example TZ=Europe/Berlin.`];
  }
  return [`Quiet hours go by the clock here: it is ${time}, time zone ${zone}.`];
}

const ALIVE_EVERY_MS = 10_000;

export interface Serving {
  /** The command, for what an owner can type instead when the port is taken. */
  command: 'ui' | 'relay';
  port: number;
  /** Open to the home network, and not only to this computer. */
  lan: boolean;
  /** Called with the port and the hosts it can be reached at from other computers: none unless `lan`. */
  opened: (port: number, others: string[]) => void;
}

/** Serve until the owner stops it. */
export function serve(server: Server, { command, port, lan, opened }: Serving): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    server.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        new RefusedError(
          error.code === 'EADDRINUSE'
            ? `Port ${port} is already in use on this computer. Choose another: hush ${command} --port ${port + 1}`
            : `hush ${command} could not be opened on port ${port}: ${error.message}`,
        ),
      );
    });
    server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
      stillAlive();
      const alive = setInterval(stillAlive, ALIVE_EVERY_MS);
      onStop(() => {
        clearInterval(alive);
        server.close(() => resolve(EXIT.ok));
        server.closeAllConnections();
      });
      opened((server.address() as AddressInfo).port, lan ? ownAddresses() : []);
    });
  });
}
