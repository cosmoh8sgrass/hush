import { DAY_NAMES } from '@u1-hush/core';
import type { ReactNode } from 'react';
import type { EngineCode } from '../../engine';
import { CAP_ROWS, LEVEL_WORDS } from '../../lib/levels';
import { sampleFailed } from '../../pages/tool/samples';
import type { LinkTo } from '../en';
import { en as format } from '../formats/en';

/** A cap of a level that the table of caps shows. */
export type CapKey = (typeof CAP_ROWS)[number]['key'];
export interface CapWords {
  label: string;
  hint: string;
}

const saidByTheEngine = (said: string): string | null => said;

/**
 * What several pages say: numbers and times, the levels, notices, charts, the way onto the printer
 * and the engine's own messages. A page in another language gives its parts that language; without
 * one they speak English.
 */
export const en = {
  format,

  notice: { info: 'Note', warning: 'Warning', error: 'Error', good: 'OK' },
  copy: { link: 'Copy link', linkCopied: 'Link copied.', copied: 'Copied.', blocked: 'Copying is blocked in this browser.' },

  levels: {
    ...LEVEL_WORDS,
    caps: Object.fromEntries(CAP_ROWS.map(({ key, label, hint }) => [key, { label, hint }])) as Record<CapKey, CapWords>,
  },

  chart: {
    showChart: 'Show chart',
    showTable: 'Show table',
    legend: 'Legend',
    sliced: 'As sliced',
    total: 'Total',
    above: (value: string, unit: string) => `above ${value} ${unit}`,
    fromTo: (from: string, to: string, unit: string) => `${from} to ${to} ${unit}`,
    noTime: (name: string) => `${name}: no time recorded.`,
    most: (name: string, most: string, highest: string) => `${name}: most time at ${most}, highest band used ${highest}.`,
    empty: 'No motion was recorded for this stretch.',
    keys: (title: string) => `${title}. Use the left and right arrow keys to read each band.`,
    timeInBand: { s: 'Seconds in each band', min: 'Minutes in each band', h: 'Hours in each band' },
    band: (range: string, sliced: string, name: string, quiet: string) => `${range}: as sliced ${sliced}, ${name} ${quiet}.`,
  },

  days: [...DAY_NAMES] as readonly string[],

  sampleFailed,

  qr: {
    tooLong: 'This plan is too long for a QR code. Use the link instead.',
    dense: 'A long schedule makes a dense code. If your phone cannot read it, copy the link, or use longer blocks.',
  },

  printSteps: {
    untested: "Nobody has printed a Hush file on a real U1 yet. These steps come from Snapmaker's printer software and from what owners and Snapmaker staff say on the Snapmaker forum.",
    plain: (how: ReactNode): ReactNode => (
      <>
        <strong>Have the quiet file as plain G-code.</strong> The printer lists only plain <code>.gcode</code> files. {how}
      </>
    ),
    open: (
      <>
        <strong>Open the printer in a browser.</strong> On a computer on the same home network, type the printer's address into the address bar. The printer's own web page opens. It is called Fluidd.
      </>
    ) as ReactNode,
    upload: (
      <>
        <strong>Upload the quiet file there.</strong> Do not start the print from Fluidd.
      </>
    ) as ReactNode,
    start: (forum: LinkTo): ReactNode => (
      <>
        <strong>Start the print on the printer's touchscreen.</strong> This matters when a print uses more than one colour. Started on the touchscreen, the printer matches your loaded filaments to the
        toolheads. Started from Fluidd, it does not: it uses the toolheads as they are numbered in the file. {forum('Snapmaker staff confirmed this on the forum')}.
      </>
    ),
    waits: (howLong: string): ReactNode => (
      <>
        <strong>Press start as soon as you can, then go to bed.</strong> The printer stands still with its heaters off for {howLong}, counted from when you press start, and shows how long is left. Cancel works
        all the time.
      </>
    ),
    timed: (
      <>
        <strong>Start close to the time you gave.</strong> The quiet stretches were placed from that start time. If you start much later, run the file through Hush again.
      </>
    ) as ReactNode,
  },

  /**
   * The engine speaks English, in the command line too. A page says the same in its own language, going
   * by the code. Null where the sentence is one that nobody foresaw: the page then shows the English one.
   */
  engine: {
    errors: {
      'not-u1': saidByTheEngine,
      'not-sliced': saidByTheEngine,
      'breaks-off': saidByTheEngine,
      'edited-after-hush': saidByTheEngine,
      'already-hushed': saidByTheEngine,
      damaged: saidByTheEngine,
      'not-started': saidByTheEngine,
      unreadable: saidByTheEngine,
    } satisfies Record<EngineCode, unknown>,
  },

  /** The printer at home, which the copy of the page that runs there can reach. */
  printer: {
    untested: 'Not yet tested on a printer',
    yours: 'Your printers',
    ready: 'Klipper is ready.',
    notReady: (state: string, message: string) => `Klipper is not ready (${state}${message ? `: ${message}` : ''}).`,
    find: 'Find my printer',
    findNote: "Don't know the address? Hush asks every address in your network, which takes about 3 seconds.",
    looking: 'Looking in your network.',
    none: (where: string, others: boolean) => `No Snapmaker U1 answered in ${where}. Is it on, and in the same network as this computer?${others ? ' These other printers did:' : ''}`,
    foundOne: (where: string) => `Found it in ${where}.`,
    foundSome: (where: string) => `Found in ${where}:`,
    another: 'Another printer with Klipper',
    inUse: 'In use',
    use: 'Use this one',
    useAt: (address: string) => `Use the printer at ${address}`,
    nameFirst: 'A name, if you have several printers',
    nameNext: 'A name for this printer',
    nameExample: 'bedroom',
    keep: 'Keep this printer',
    keepNote: 'It goes into your Hush settings, where hush status, hush on and hush send find it too.',
    address: 'Printer address on your network',
    test: 'Test connection',
    addressNote: 'Kept in this browser only. The same address you use to open the printer in a browser.',
    asking: 'Asking the printer.',
    connected: (base: string) => `Connected to ${base}.`,
    macros: 'The Hush macros are installed.',
    noMacros: 'The Hush macros are not installed.',
    send: {
      title: 'Or send it from here',
      about: 'This page runs on your own computer, so it can put the file on the printer for you. It only uploads. It does not start the print.',
      go: 'Send to printer',
      as: (name: ReactNode, plate: boolean): ReactNode => (
        <>
          Sent as {name}
          {plate ? ', the plain G-code of the plate shown.' : '.'}
        </>
      ),
      sending: 'Sending. A large file can take a few minutes.',
      sent: (path: ReactNode): ReactNode => (
        <>
          Sent. It is on the printer as {path}. Now start it on the printer's touchscreen, not in Fluidd, so the printer matches your filaments to the toolheads.
        </>
      ),
    },
  },
};

export type CommonTexts = typeof en;
