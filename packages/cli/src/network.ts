import { connect } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';
import { identifyPrinter } from '@u1-hush/printer';
import type { FoundPrinter } from '@u1-hush/printer';
import { UsageError } from './errors.js';

/**
 * Look for printers in the home network: knock at one port of every address in it, and ask those
 * that open who they are. Only private addresses, only when the owner asks, and nothing is sent to
 * an address whose port is closed.
 */

/** Moonraker's port on the U1. */
const PORT = 7125;
/** A printer on Wi-Fi may need a moment to wake its radio. A free address never answers, so this is what a search costs. */
const KNOCK_MS = 1500;
const AT_ONCE = 256;
/** More networks than this are those of virtual machines and containers. */
const MOST_NETWORKS = 4;

const numberOf = (address: string): number => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
const textOf = (address: number): string => [24, 16, 8, 0].map((shift) => Math.floor(address / 2 ** shift) % 256).join('.');

const PRIVATE: ReadonlyArray<[string, number]> = [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['127.0.0.0', 8],
];
export const isPrivate = (address: string): boolean => PRIVATE.some(([net, bits]) => Math.floor(numberOf(address) / 2 ** (32 - bits)) === Math.floor(numberOf(net) / 2 ** (32 - bits)));

/** A part of a network, as it is written: "192.168.1.0/24". */
export interface Range {
  text: string;
  first: number;
  last: number;
}

export function parseRange(text: string): Range {
  const match = /^((?:\d{1,3}\.){3}\d{1,3})(?:\/(\d{1,2}))?$/.exec(text.trim());
  const address = match?.[1] ?? '';
  const bits = Number(match?.[2] ?? 32);
  if (match === null || address.split('.').some((part) => Number(part) > 255) || bits > 32) throw new UsageError(`"${text}" is not a part of a network. Write it like 192.168.1.0/24.`);
  if (!isPrivate(address)) throw new UsageError(`${address} is not in a home network. Hush only looks at private addresses, like 192.168.1.0/24.`);
  if (bits < 24) throw new UsageError(`${text} is more than 256 addresses. Name a smaller part, like ${address.replace(/\.\d+$/, '.0')}/24.`);
  const size = 2 ** (32 - bits);
  const start = Math.floor(numberOf(address) / size) * size;
  // The first address names the network and the last one is for everybody in it.
  const ends = bits <= 30 ? 1 : 0;
  return { text: bits === 32 ? address : `${textOf(start)}/${bits}`, first: start + ends, last: start + size - 1 - ends };
}

export const isIn = (address: string, ranges: readonly Range[]): boolean => /^(\d+\.){3}\d+$/.test(address) && ranges.some(({ first, last }) => numberOf(address) >= first && numberOf(address) <= last);

/** The networks this computer is in, each cut to the 254 addresses around its own: what a home router gives out. */
export function ownRanges(interfaces: Readonly<NodeJS.Dict<NetworkInterfaceInfo[]>>): Range[] {
  const own = Object.entries(interfaces)
    // The network of a virtual machine comes last: the main one may look like it, so it is not left out.
    .sort(([a], [b]) => Number(/docker|wsl|virtual|vmware|vEthernet|br-|veth/i.test(a)) - Number(/docker|wsl|virtual|vmware|vEthernet|br-|veth/i.test(b)))
    .flatMap(([, list]) => list ?? [])
    .filter(({ family, internal, address }) => family === 'IPv4' && !internal && isPrivate(address));
  const ranges = new Map(own.map(({ address }) => parseRange(`${address}/24`)).map((range) => [range.text, range]));
  return [...ranges.values()].slice(0, MOST_NETWORKS);
}

/** Whether something listens at that port. */
function opens(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const end = (open: boolean): void => {
      clearTimeout(timer);
      socket.destroy();
      done(open);
    };
    const timer = setTimeout(() => end(false), KNOCK_MS);
    socket.on('connect', () => end(true));
    socket.on('error', () => end(false));
  });
}

/** Printers in these ranges, the U1s first. */
export async function findPrinters(ranges: readonly Range[]): Promise<FoundPrinter[]> {
  const addresses = ranges.flatMap(({ first, last }) => Array.from({ length: last - first + 1 }, (_, i) => first + i));
  const found: Array<{ at: number; printer: FoundPrinter }> = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let at = addresses[next++]; at !== undefined; at = addresses[next++]) {
      const host = textOf(at);
      const printer = (await opens(host, PORT)) ? await identifyPrinter(host) : null;
      if (printer !== null) found.push({ at, printer });
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, addresses.length) }, worker));
  return found.sort((a, b) => Number(b.printer.u1) - Number(a.printer.u1) || a.at - b.at).map(({ printer }) => printer);
}
