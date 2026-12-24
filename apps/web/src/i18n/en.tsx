import type { ReactNode } from 'react';
import { formatDuration, formatNumber, formatPercent } from '../lib/format';
import { PATHS } from '../lib/route';
import follow from '../pages/home/product/follow.webp';
import resultPhone from '../pages/home/product/result-phone.webp';
import result from '../pages/home/product/result.webp';
import { PLAYER_WORDS } from '../player/MotionPlayer';

/** A link inside a sentence. The page knows where it goes; the sentence only knows its words. */
export type LinkTo = (words: string) => ReactNode;

/** Pairs and steps have a fixed length, so that one that is missing in a translation does not compile either. */
export const pair = (name: string, text: string): readonly [string, string] => [name, text];
export const steps = (first: string, second: string, third: string): readonly [string, string, string] => [first, second, third];

/**
 * Every word of the start page, the header and the footer. The other languages have the type of
 * this object, so a text that is missing in one of them does not compile.
 *
 * The names of the levels are not here: the rest of Hush is in English, and an owner has to find
 * "Night" again on the next page, on the printer and in the file.
 */
export const en = {
  number: formatNumber as (value: number) => string,
  duration: formatDuration as (seconds: number) => string,
  percent: formatPercent as (percent: number) => string,

  /** Of the pages there are in every language. */
  titles: {
    [PATHS.home]: 'Hush: night mode for the Snapmaker U1',
    [PATHS.quiet]: 'Quiet a file · Hush',
    [PATHS.follow]: 'Your print · Hush',
    [PATHS.test]: 'Test print · Hush',
  },
  skip: 'Skip to content',

  header: {
    main: 'Main',
    how: 'How it works',
    proof: 'Proof',
    meter: 'Noise meter',
    printer: 'On the printer',
    test: 'Test print',
    quiet: 'Quiet a file',
    toLight: 'Switch to the light theme',
    toDark: 'Switch to the dark theme',
    light: 'Light theme',
    dark: 'Dark theme',
    openMenu: 'Open the menu',
    closeMenu: 'Close the menu',
    language: 'Language',
  },

  footer: {
    about: 'Night mode for the Snapmaker U1. Free software under the GPL-3.0-or-later licence.',
    use: 'Use it',
    read: 'Read',
    source: 'Source',
    check: 'Check it yourself',
    compare: 'Other ways to print quietly',
    twoFiles: 'Compare two files',
    documents: 'Documents',
    help: 'When something goes wrong',
    downloads: 'Downloads',
    problem: 'Report a problem',
    privacy: 'No analytics, no cookies, no uploads.',
    hosted: 'The page connects only to this site.',
    local: 'This copy runs in your home. It connects only to the computer it runs on and to the printer address you give it.',
    marks: 'Not affiliated with Snapmaker. Snapmaker and U1 are trademarks of their owner.',
  },

  sliced: PLAYER_WORDS.sliced,

  hero: {
    title: <>Night mode for your Snapmaker&nbsp;U1</>,
    lede: 'Hush rewrites your sliced file so the printer moves gently while you sleep. You see the time it costs before you print.',
    quiet: 'Quiet a file',
    measure: 'Have a U1? Measure it',
    /** Only in the other languages: what waits behind the buttons. */
    english: '',
    show: 'Show the print at a level',
    travel: 'Travels up to',
    takes: 'Print takes',
    note: "Each hill is one layer of a real four-colour print. Its height is the toolhead's planned speed.",
  },

  replay: {
    title: 'The same moves, in less of a rush',
    lede: 'One printer as sliced and one at Night, drawing the same path side by side. Pick a side to hear its motors.',
    failed: 'The replay could not be loaded.',
    player: PLAYER_WORDS,
    caption: (least: string, most: string, whole: string) =>
      `Sixteen seconds of a four-colour print, with one tool change, in real time. Both sides make exactly the same moves. Night makes the whole print, ${whole} as sliced, ${least} to ${most} longer, depending on how fast the nozzles heat.`,
  },

  hours: {
    title: 'Only the hours you need',
    lede: 'Layers inside your quiet hours print gently. The rest print exactly as sliced.',
    quietHours: 'Quiet hours',
    starts: 'Print starts',
    takes: 'Takes, as sliced',
    level: 'Level for the quiet hours',
    answer: (from: string, to: string, done: string, later: ReactNode) => (
      <>
        Quiet from {from} to {to}. Finishes at {done}, {later} than as sliced.
      </>
    ),
    later: (time: string) => `${time} later`,
    nothing: (done: string) => `Finishes at ${done}, before the quiet hours begin. Nothing is slowed.`,
    note: (adds: string, level: string) =>
      `A sketch: it uses the ${adds} that ${level} adds to this project's one-colour sample. For your own file, Hush plans every move and gives the real switch times.`,
  },

  /** Photographs of the pages that exist in this language. */
  pictures: { result, resultPhone, follow },

  result: {
    title: 'You know the finish before you start',
    lede: 'Drop a file on the page. Every level says when it would be done, and Hush counts the jolts it leaves: the hard starts and stops that a table passes on.',
    picture: 'The result page for a sample print: quiet from 21:49, done at 22:41, 8 minutes later than as sliced, and 10,916 jolts become none. Below, the print at every level on one clock.',
    more: 'Try it with a sample print',
  },

  printer: {
    title: 'Or set it once, on the printer',
    lede: 'Give the U1 your night hours. From 22:00 it holds back whatever you print, from any slicer, and in the morning it lets go. There is no file to process.',
    picture: 'The printer page during a print: quiet mode is on until 07:00, top speed 200 mm/s where the print asked for 500, acceleration 2,500 mm/s² where it asked for 10,000.',
    caption: "The page of hush ui, connected to Snapmaker's firmware running on a PC. Nobody has tried it on a real U1 yet.",
    more: 'What it puts on the printer',
  },

  phone: {
    title: 'Take the print to bed',
    follow: {
      title: 'Follow it',
      text: 'Scan a code, and the phone counts down to the next change and to the finish. It goes by the plan, with no connection to the printer.',
      picture: 'A phone that says: Quiet until it is done. 37 minutes to go, done at 22:41.',
    },
    log: {
      title: 'Ask how the night was',
      text: 'Leave the phone by the bed. In the morning it shows when it was loudest and which layer was printing. It keeps levels, never sound.',
      picture: 'A phone with the log of a night: loudest at 22:24, a chart of every minute, and what the print was doing then.',
      caption: 'The recording in this picture is simulated.',
    },
    more: 'Open the noise meter',
  },

  terminal: {
    title: 'Every export, by itself',
    lede: 'Name the folder your slicer exports to. Each file that lands there gets a quiet copy. The web page can do it too, in Chrome or Edge, and OrcaSlicer can send its prints through Hush.',
    label: 'What the command prints',
    more: 'The command line, for Windows, macOS and Linux',
  },

  rest: {
    title: 'And more, when you need it',
    presets: pair('Quiet presets', 'For Snapmaker Orca and OrcaSlicer, made from the profiles they ship or from your own.'),
    own: pair('Your own limits', 'Speed, acceleration and each fan, in place of a level.'),
    time: pair('A time to keep to', 'The level loosens just enough for the print to be done by then.'),
    start: pair('When to start', 'The next day hour by hour, with the finish and the jolts of each start. For several prints, also which goes first.'),
    undo: pair('Undo', 'A quiet file gives the sliced one back, byte for byte.'),
    home: pair('Smart home', 'A button on the phone or Home Assistant switches quiet mode.'),
    share: pair('Keep the answer', 'As a picture, as text, or in the calendar.'),
    offline: pair('No connection needed', 'Open the page once, or install it, and it works offline.'),
  },

  changes: {
    title: 'It slows what you hear, and leaves the part alone',
    lede: 'Night, next to a stock profile. The shape of the part, the extrusion and the temperatures are never changed.',
    travel: { title: 'Fast moves', heard: 'Motor and belt whine', what: 'travel speed' },
    accel: { title: 'Hard starts', heard: 'A shove on the frame', what: 'acceleration' },
    bed: { title: 'Z-hops', heard: 'A thump on every hop', what: 'bed acceleration' },
    dock: { title: 'Tool changes', heard: 'A clunk at the dock', what: 'dock speed' },
    fromTo: (what: string, from: string, to: string) => `${what} from ${from} to ${to}`,
    from: (what: string, from: string) => `${what}, from ${from}`,
    more: 'See every rule and the firmware command behind it',
  },

  evidence: {
    title: "Checked move by move in Snapmaker's own firmware code",
    lede: "Every square is one quiet file, planned by the U1's firmware on a PC. It accepted all of them, and no quiet layer had a move over a limit that a file can set. The part a PC cannot check is the sound.",
    picture: (accepted: number, runs: number) => `${accepted} of ${runs} runs accepted`,
    accepted: (accepted: number, runs: number) => (
      <>
        {accepted} <span>of {runs}</span>
      </>
    ),
    acceptedWhat: (files: number) => `quiet files accepted, from ${files} sliced files at three levels`,
    moves: "moves in quiet layers compared with the level's caps",
    over: 'moves over a limit that a file can set',
    more: 'Check it yourself, in this browser',
  },

  chooser: {
    title: 'Which way is for me?',
    lede: 'Hush can work on this site, on your computer, in the slicer or on the printer. Two or three answers tell you where.',
    often: { ask: 'What should be quiet?', once: 'This one print', nights: 'Every print at night', always: 'Every print, day and night' },
    onPrinter: {
      ask: 'May Hush put a file on the printer?',
      hint: 'A small macro file. It needs Advanced Mode but no root, and one command takes it off again.',
      yes: 'Yes',
      no: 'No, leave the printer alone',
    },
    slicer: { ask: 'Which slicer do you use?', other: 'Another one' },
    command: 'What to type',
    copying: { copy: 'Copy', copied: 'Copied', blocked: 'Copy blocked' },
    download: 'Get the command line',
    ways: {
      page: {
        title: 'Quiet the file on this site',
        steps: steps(
          'Slice as usual and export the plate as G-code.',
          'Drop the file here. Pick a level, and your quiet hours if you have any.',
          'Upload the quiet file in Fluidd and start it on the touchscreen.',
        ),
        note: 'Nothing to install, and your file never leaves the browser.',
        go: 'Quiet a file',
      },
      printer: {
        title: 'Hours on the printer itself',
        steps: steps(
          'On the touchscreen, switch on Advanced Mode (Settings, Maintenance).',
          'Type this once, with your own hours and the address you open Fluidd with.',
          'Print as always, from any slicer. The printer watches the clock.',
        ),
        note: "The first time, it restarts the printer's firmware. It was tested with Snapmaker's firmware on a PC, not yet on a real U1.",
        go: 'See what it does',
      },
      watch: {
        title: 'A folder that Hush watches',
        steps: steps(
          'Choose a folder for your sliced files.',
          'Let the command line watch it. In Chrome or Edge, "Watch a folder" on this site does the same.',
          'Export there as always, and print the copy that ends in _hush.',
        ),
        note: 'Quiet hours are counted from the export, so start the print soon after it.',
        go: 'Watch a folder in the browser',
      },
      relay: {
        title: 'A stop on the way to the printer',
        steps: steps(
          'Start the relay on your computer, with the address you open Fluidd with.',
          'In OrcaSlicer, open the connection settings of the printer: Host Type "Octo/Klipper", Hostname http://127.0.0.1:4875.',
          'Send prints as always. They arrive on the printer quiet.',
        ),
        note: "Tested with OrcaSlicer's requests and Snapmaker's firmware on a PC, not yet with the program and a printer.",
        go: 'Get the command line',
      },
      presets: {
        title: 'Quiet presets in the slicer',
        steps: steps(
          'Download the Night presets. Keep the ZIP as it is.',
          'In Snapmaker Orca: File, Import, Import Configs.',
          'Under Process, pick the twin of your preset, such as "Hush Night 0.20mm Standard".',
        ),
        note: 'Presets slow the toolhead only. The thump of the bed and the tool changes stay; a quiet file softens those too.',
        go: 'Download the presets',
      },
    },
  },

  measure: {
    title: 'Nobody has measured it yet. You could be first.',
    text: 'Code makes no sound, so there is no decibel figure on this site. If you have a U1, print a ready-made test. It switches between normal and Night on its own, and your phone hears the difference.',
    needs: (grams: number) => `One tap, ${grams} g of PLA, about half an hour.`,
    get: 'Get the test print',
    picture: 'The noise meter on a phone while it listens to a test print, with one button: The first layer is starting.',
  },

  questions: {
    title: 'Questions',
    list: {
      quieter: {
        question: 'How much quieter is it?',
        answer: (how: LinkTo, test: LinkTo) => (
          <>
            Not known yet, so this site gives no number. Hush lowers the speeds and accelerations that make motors whine and frames shake, and {how('the page on how it works')} shows why that
            should be quieter. The {test('test print')} and a phone will tell you for your own printer and room.
          </>
        ),
      },
      longer: {
        question: 'How much longer does a print take?',
        answer: (evening: string, night: string, silent: string) =>
          `On this project's two samples, a print that is quiet from start to end takes ${evening} longer at Evening, ${night} at Night and ${silent} at Silent. With quiet hours, only the layers inside them are slowed. You see the figure for your own file before you print.`,
        range: (from: string, to: string) => `${from} to ${to}`,
      },
      slider: {
        question: 'Can I just turn the speed down?',
        answer: (longer: string, left: string, compare: LinkTo) => (
          <>
            You can, and for a print that is already running it is the quickest help. But it leaves the accelerations as they are: at half speed, the one-colour sample takes {longer} longer and {left} of its hard
            starts and stops are still there. {compare('Every way, side by side')}.
          </>
        ),
      },
      printer: {
        question: 'Do I have to change anything on the printer?',
        answer: (printer: LinkTo) => (
          <>
            No. Hush rewrites the sliced file, using commands the stock U1 firmware already has. If you would rather set it once, {printer('the printer can keep night hours itself')}.
          </>
        ),
      },
      compensation: {
        question: 'Firmware 2.2.0 has Motor Vibration Compensation. Do I still need Hush?',
        answer: (printer: LinkTo) => (
          <>
            Use both. Snapmaker's feature corrects the motors' steps, and it is off until you calibrate it. Hush slows the motors, and also softens starts, stops, corners, the bed and tool
            changes. At Night, a print also stays within the speeds the calibration tests. {printer('How to switch it on')}.
          </>
        ),
      },
      uploaded: {
        question: 'Is my file uploaded?',
        answer:
          'No. It is read and rewritten inside your browser. The site has no server code that could take a file, and its security policy makes your browser block connections to anywhere else.',
      },
      look: {
        question: 'Will the part look different?',
        answer:
          'Its shape, extrusion and temperatures stay exactly as sliced. A slowed outer wall next to an untouched one can show as a change in sheen, so with quiet hours the outer walls keep their sliced speed unless you turn that off.',
      },
      real: {
        question: 'Has it run on a real U1?',
        answer: (accepted: number, runs: number) =>
          `Not yet. ${accepted} of ${runs} quiet files were accepted by Snapmaker's own firmware code on a PC, but nobody has printed one. Stay near the printer for the first layers, as with any new file.`,
      },
      cost: {
        question: 'What does it cost?',
        answer: (source: LinkTo) => (
          <>Nothing. Hush is free software under the GPL. {source('The source is on GitHub')}, with a command-line version for Windows, macOS and Linux.</>
        ),
      },
    },
  },

  morning: { title: 'Wake up to a finished print' },
};

export type Texts = typeof en;
