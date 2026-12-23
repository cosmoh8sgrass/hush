import { describe, expect, it } from 'vitest';
import type { FoundPrinter } from '@u1-hush/printer';
import { withFound } from '../src/commands/find.js';
import { isPrivate, ownRanges, parseRange } from '../src/network.js';
import { hush } from './run.js';

/**
 * Where `hush find` looks and what it keeps. That it finds a printer and tells a U1 from another one is tested
 * on live printers in test/live. No test here or there looks at the network of the computer it runs on.
 */

const ends = (text: string): [string, number, number] => {
  const { text: shown, first, last } = parseRange(text);
  return [shown, first % 256, last % 256];
};

describe('where hush find looks', () => {
  it('reads a part of a network, without the address that names it and the one for everybody', () => {
    expect(ends('192.168.1.77/24')).toEqual(['192.168.1.0/24', 1, 254]);
    expect(ends('10.0.0.130/26')).toEqual(['10.0.0.128/26', 129, 190]);
    expect(ends('172.16.4.9')).toEqual(['172.16.4.9', 9, 9]);
  });

  it.each([
    ['an address on the internet', '8.8.8.0/24', /not in a home network/],
    ['a network next to a private one', '172.32.0.0/24', /not in a home network/],
    ['more than 256 addresses', '192.168.0.0/16', /more than 256/],
    ['a number too large', '192.168.1.300', /not a part of a network/],
    ['a name', 'home', /not a part of a network/],
  ])('refuses %s before it looks anywhere', (_label, range, message) => {
    expect(hush(['find', '--network', range])).toMatchObject({ code: 2, stdout: '', stderr: expect.stringMatching(message) });
    expect(hush(['ui', '--no-open', '--network', range])).toMatchObject({ code: 2, stdout: '', stderr: expect.stringMatching(message) });
  });

  it("takes the 254 addresses around the computer's own, private ones only, with virtual networks last", () => {
    const at = (address: string, family: 'IPv4' | 'IPv6' = 'IPv4', internal = false) => ({ address, family, internal, netmask: '255.255.0.0', mac: '', cidr: null, scopeid: 0 }) as never;
    const ranges = ownRanges({
      'vEthernet (WSL)': [at('172.20.0.1')],
      'Wi-Fi': [at('fe80::1', 'IPv6'), at('192.168.178.23')],
      Ethernet: [at('192.168.178.24'), at('10.1.2.3')],
      'Loopback Pseudo-Interface 1': [at('127.0.0.1', 'IPv4', true)],
      Work: [at('100.64.3.1'), at('8.8.4.4')],
    });
    expect(ranges.map(({ text }) => text)).toEqual(['192.168.178.0/24', '10.1.2.0/24', '172.20.0.0/24']);
    expect(['192.168.0.1', '172.31.255.1', '10.9.9.9', '172.15.0.1', '192.169.0.1', '11.0.0.1'].map(isPrivate)).toEqual([true, true, true, false, false, false]);
  });
});

describe('what hush find keeps', () => {
  const u1 = (address: string, name: string | null = null): FoundPrinter => ({ address, u1: true, name, state: 'ready' });
  const here = [parseRange('192.168.1.0/24')];
  const kept = (settings: Record<string, string>, found: FoundPrinter[]) => withFound(settings, found, here).settings;

  it('puts one printer in as the usual one, and gives several the names from their touchscreens', () => {
    expect(kept({ level: 'silent' }, [u1('192.168.1.50')])).toEqual({ level: 'silent', printer: '192.168.1.50' });
    expect(kept({}, [u1('192.168.1.50', 'Bedroom U1'), u1('192.168.1.51'), u1('192.168.1.52', '客厅')])).toEqual({
      'printer.bedroom-u1': '192.168.1.50',
      'printer.u1': '192.168.1.51',
      'printer.u1-2': '192.168.1.52',
    });
  });

  it('follows a printer whose address changed, and only when there is no doubt that it is the same one', () => {
    expect(kept({ printer: '192.168.1.44' }, [u1('192.168.1.50')])).toEqual({ printer: '192.168.1.50' });
    expect(kept({ 'printer.attic': '192.168.1.44' }, [u1('192.168.1.50')])).toEqual({ 'printer.attic': '192.168.1.50' });
    // Its old address was not looked at, or it has a name that cannot be compared: the new one is another printer.
    expect(kept({ printer: '10.0.0.4' }, [u1('192.168.1.50')])).toEqual({ printer: '10.0.0.4', 'printer.u1': '192.168.1.50' });
    expect(kept({ printer: '192.168.1.44' }, [u1('192.168.1.50'), u1('192.168.1.51')])).toMatchObject({ printer: '192.168.1.44' });
    expect(kept({ printer: '192.168.1.50' }, [u1('192.168.1.50')])).toEqual({ printer: '192.168.1.50' });
  });
});
