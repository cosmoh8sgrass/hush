import { AB_LEAD_LAYERS, AB_MAX_BLOCK_SECONDS, AB_SHORTEST_BLOCK_SECONDS, CALENDAR_ENGLISH, joltSources, JOLT_NOTE, LEVELS, pauseNote, proofLines } from '@u1-hush/core';
import type { AboveCapReason, EditCounts, FileProof, HushReport, JoltSource, PrintPause, SliceAdvice } from '@u1-hush/core';
import type { ReactNode } from 'react';
import type { QuietLevelId } from '../../engine';
import { formatBytes, formatNumber } from '../../lib/format';
import { MISSING } from '../../pages/tool/form';
import type { LinkTo } from '../en';

const plural = (count: number, one: string, many: string): string => `${formatNumber(count)} ${count === 1 ? one : many}`;

/** From one time to another, or one that touches an end of the day that is shown. */
export type FreeStart = { at: string } | { until: string } | { from: string; to: string };

/** The page's own sentence for a warning, or null for one it cannot say. `said` is the engine's sentence in English. */
export type Warning = (said: string, report: HushReport) => string | null;

/** Every word of the page that quiets a file, besides those in `common`. */
export const en = {
  page: {
    title: 'Quiet a file',
    lede: 'Drop a sliced file and see at once what a quiet print costs in time. Your file never leaves this browser.',
    yours: 'Your file',
    levels: 'Three levels of quiet, or your own',
    notSliced: (name: string) => `"${name}" is not a sliced file. Hush reads .gcode and .gcode.3mf files. In Snapmaker Orca, slice the plate and export the G-code.`,
  },

  drop: {
    title: 'Drop your sliced file here',
    hint: (
      <>
        A <code>.gcode</code> or <code>.gcode.3mf</code> file from Snapmaker Orca, or several
      </>
    ) as ReactNode,
    choose: 'Choose a file',
    watch: 'Watch a folder',
    watchAgain: (folder: string) => `Watch ${folder} again`,
    watchNote: 'In a watched folder, every file your slicer exports gets a quiet copy next to it.',
    watchOther: (link: LinkTo): ReactNode => <>{link('Watch another folder')}.</>,
    install: (link: LinkTo): ReactNode => <>{link('Install Hush as an app')} to open print files with it, also without a connection.</>,
    samples: 'No file to hand? Try a sample print.',
    sampleNames: { four: 'Four-colour sample', one: 'One-colour sample' },
    sample: (layers: number, toolChanges: number) => `${layers} layers, ${toolChanges === 0 ? 'no tool changes' : `${toolChanges} tool changes`}`,
    loading: 'Loading the sample',
    samplesNote: 'Test prints this project sliced for the U1 with Snapmaker Orca. They load from this site.',
  },

  file: {
    about: ({ sample, restored, size, plates }: { sample: boolean; restored: boolean; size: string; plates: number }) =>
      `${sample ? 'Sample print, ' : ''}${restored ? 'A quiet file from Hush, back as it was sliced. ' : ''}${size}${plates > 1 ? `, ${plates} plates` : ''}`,
    saveSliced: 'Save the sliced file',
    another: 'Another file',
  },

  open: {
    refused: 'Hush cannot quiet this file.',
    planning: 'Planning your print.',
    stages: { reading: 'Reading the file', sliced: 'Planning the print as sliced', quiet: 'Planning it again, quiet' },
    progress: 'Progress',
    moment: 'One moment',
    download: 'Download the quiet file',
    downloadWaiting: 'Download the waiting file',
    unchanged: 'Nothing to change: print the file you have.',
    saved: 'Saved.',
    savedWaiting: (at: string) => `Saved. Press start now and it begins at ${at}.`,
    howToPrint: 'How to print it',
    making: 'Making the file',
    notU1: 'This file was not sliced for a U1.',
    breaksOff: 'Part of this file is missing.',
    stopped: 'The engine stopped.',
    anyway: 'Process it anyway',
    anywayNote: 'If you know this file is for a U1, you can process it anyway.',
    missing: 'One thing is missing',
    waitFailed: 'The waiting file could not be made.',
    plates: 'Plate shown',
    plate: (name: string) => name,
    onlyThis: 'Leave the other plates as sliced',
    ready: 'The quiet file is ready.',
    howQuiet: 'How quiet',
    fineTune: 'Fine-tune',
    details: 'Your quiet file, move by move',
    howToPrintQuiet: 'How to print the quiet file',
  },

  /** What happens to a print, for the head of the page. `lead` and `done` make one sentence. */
  answer: {
    done: (at: string) => `done at ${at}.`,
    fullSpeed: 'Full speed all the way,',
    tooShort: 'This print is too short to compare two modes, so nothing is changed.',
    neverQuiet: 'It never runs into your quiet hours, so nothing is slowed.',
    allLevels: 'Normal and three levels in turn,',
    inTurn: (level: string | null) => `Normal and ${level ?? 'your own limits'} in turn,`,
    /** Null for limits of the owner's own. */
    whole: (level: string | null) => `${level === null ? 'Your own limits' : `${level} mode`} all the way,`,
    quietWhole: 'Quiet all the way,',
    quietFrom: (from: string) => `Quiet from ${from},`,
    quietUntil: (to: string) => `Quiet until ${to},`,
    quietBetween: (from: string, to: string) => `Quiet from ${from} to ${to},`,
    quietFor: (time: string) => `Quiet for ${time},`,
    sameTime: 'At the same time as sliced.',
    later: (time: string) => `${time.charAt(0).toUpperCase()}${time.slice(1)} later than as sliced.`,
    earlier: (time: string) => `${time.charAt(0).toUpperCase()}${time.slice(1)} earlier than as sliced.`,
    atMost: (time: string) => `Up to ${time} later if your nozzles heat faster than Hush assumes.`,
    levels: (first: string, next: ReadonlyArray<{ level: string; from: string }>) => `${[first, ...next.map(({ level, from }) => `${level} from ${from}`)].join(', then ')}.`,
    jolts: {
      same: (count: string) => `${count} jolts, as many as sliced.`,
      none: (before: string) => `${before} jolts become none.`,
      fewer: (before: string, after: string) => `${before} jolts become ${after}.`,
    },
    tooLong: (by: string) => `Too long to be done by ${by}, even as sliced.`,
    inTime: (by: string) => `In time for ${by}.`,
    loosened: (level: string | null, by: string) => (level === null ? `Your limits would miss ${by}, so they are loosened, just enough.` : `${level} would miss ${by}, so it is loosened, just enough.`),
    loosenedToAdd: (level: string | null, time: string) =>
      level === null ? `Your limits would add more than ${time}, so they are loosened, just enough.` : `${level} would add more than ${time}, so it is loosened, just enough.`,
    pause: pauseNote as (pauses: readonly PrintPause[], clock: (seconds: number) => string, timed: boolean) => string | null,
  },

  missing: MISSING,

  picker: {
    about: { evening: LEVELS.evening.description, night: LEVELS.night.description, silent: LEVELS.silent.description } as Record<QuietLevelId, string>,
    travel: (speed: string) => `Travel ${speed} mm/s`,
    accel: (accel: string) => `Accel. ${accel} mm/s²`,
    ownAbout: 'Set speeds, acceleration and fans yourself.',
    joltNote: JOLT_NOTE as string,
    hills: "The hills show one print's planned speeds at each level, on one scale.",
    noTime: 'No time added',
    cost: (added: ReactNode, finish: string): ReactNode => (
      <>
        {added} done {finish}
      </>
    ),
    jolts: (before: string) => `${before} jolts`,
    become: 'become',
    waiting: 'Working it out',
    caps: 'What each level caps',
    capsCaption: 'Limits applied by each level, as the engine defines them',
    limit: 'Limit',
    selected: '(selected)',
    capsNote: '"As sliced" means Hush leaves that setting alone. Extrusion, temperatures and the shape of the part are never changed.',
  },

  own: {
    rows: {
      travelSpeed: { label: 'Travel speed', hint: 'Moves between lines, and the trips to the tool dock' },
      printSpeed: { label: 'Print speed', hint: 'Moves that lay down plastic' },
      accel: { label: 'Acceleration', hint: 'How hard the toolhead starts and stops: most of the knocking' },
      auxFanMax: { label: 'Auxiliary fan', hint: 'The fan at the side of the chamber' },
      coverFanMax: { label: 'Top cover fan', hint: 'The printer still turns it up when the chamber gets warm' },
      partFanMax: { label: 'Part fan', hint: 'It cools the print: lower it only if overhangs may suffer' },
    },
    follows: (level: string) => `Corners and Z moves follow ${level}.`,
    back: (level: string) => `Back to the numbers of ${level}`,
    avoid: 'Speeds to avoid',
    avoidNone: 'none',
    avoidWrong: 'Write the slower speed first, like 120-180. Up to 500.',
    avoidHint: (check: LinkTo): ReactNode => <>Where your printer is loud. Moves that would run in between run at the slower end. The {check('speed check')} finds them.</>,
  },

  extras: {
    title: 'Extras',
    time: 'Keep to a time',
    timeAbout: 'When the level you picked would take too long, Hush raises its limits, just enough to be in time and no more.',
    which: 'Which time',
    doneBy: 'Done by',
    addAtMost: 'Add at most',
    surface: 'Protect surface finish',
    surfaceAbout: 'Outer walls keep their sliced speed and acceleration, so they stay as loud as sliced.',
    /** Why it starts on or off for each way of timing the print. */
    surfaceDefault: {
      whole: 'Off to start with for a whole print: every layer is slowed the same way, so there is no change part-way up to hide.',
      hours: 'On to start with for quiet hours: a slowed outer wall next to an untouched one can show as a change in sheen.',
      ab: 'Off to start with in A/B test mode: the test should hear every move the level can slow.',
    },
    auxFan: 'Limit the auxiliary fan',
    /** `share` in per cent, null where the level leaves the fan alone. */
    auxFanAbout: (level: string, share: number | null, partFanFree: boolean) => {
      if (share === null) return `${level} leaves the auxiliary fan as sliced, so this has no effect at this level.`;
      const what = share <= 0 ? `${level} switches the cavity fan off where the filament allows it.` : `${level} caps the cavity fan at ${share} %.`;
      return partFanFree ? `${what} The part-cooling fan is left as sliced.` : what;
    },
    coverFan: "Quiet the top cover's fan",
    coverFanAbout: (level: string, share: number | null) =>
      share === null
        ? `${level} leaves it as sliced, so this has no effect at this level.`
        : `With the top cover fitted: its fan starts ${share <= 0 ? 'off' : `at ${share} %`} instead of the 60 % every Snapmaker profile asks for. The printer still turns it up by itself when the chamber gets warm.`,
    light: 'Chamber light off while it is quiet',
    lightAbout: 'For a printer in the bedroom. The camera then sees nothing: leave the light on if you make timelapses or want the printer to notice a failed print.',
    ab: 'A/B test mode (for measuring with the noise meter)',
    // Uneven on purpose: the meter lines a recording up with the plan by the pattern of block
    // lengths, and blocks of one length would fit just as well one block late.
    abAbout: `The first ${AB_LEAD_LAYERS} layers print as sliced. After that the print alternates between normal and the quiet level in blocks of about ${Math.round(AB_SHORTEST_BLOCK_SECONDS / 60)} to ${AB_MAX_BLOCK_SECONDS / 60} minutes, so one print compares the two. Use a print you do not mind looking uneven.`,
    abAll: 'Try all three levels in this print',
    abAllAbout: 'The quiet blocks take turns at Evening, Night and Silent, and the meter says which level is enough for you. Best with a print of 40 minutes or more: each level needs blocks of its own.',
  },

  reuse: {
    remembers: 'This browser remembers your settings for the next print.',
    link: 'Copy a link to them',
    linkCopied: 'Link copied',
    startOver: 'Start over',
    command: 'The same as a command',
    copy: 'Copy',
    copied: 'Copied',
    preset: 'The same as a slicer preset',
    presetAbout: (name: ReactNode): ReactNode => (
      <>
        {name}: the profile of this file with every speed and acceleration held to the level you chose. It slows the whole print, so for quiet hours stay with a quiet file.
      </>
    ),
    savePreset: 'Save the preset',
    presetNote: 'In the slicer: File, Import, Import Configs. Then pick it under Process.',
  },

  presets: {
    title: 'Or slice it quiet',
    lede: (count: number, slicer: string) => `Add Hush to your slicer and pick it like any other process. There is a quiet twin of all ${count} presets ${slicer} ships for the U1.`,
    slicer: 'Your slicer',
    get: (level: string) => `${level} presets`,
    import: (slicer: string): ReactNode => (
      <>
        In {slicer}, open <strong>File, Import, Import Configs</strong> (not Import Zip Archive) and choose the ZIP as it is.
      </>
    ),
    pick: (example: string): ReactNode => (
      <>
        Under <strong>Process</strong>, pick the twin of the preset you use, such as <strong>{example}</strong>. Slice and print as always.
      </>
    ),
    note: 'A preset slows the toolhead for the whole print. A quiet file also softens the bed and the tool changes, can keep to your quiet hours, and tells you the finish time before you print.',
  },

  timing: {
    when: 'When',
    whenQuiet: 'When to be quiet',
    whole: 'The whole print',
    hours: 'Only in quiet hours',
    starts: 'Starts',
    now: 'Now',
    later: 'Later',
    startAt: 'Start date and time',
    wait: 'Press start now, and let the printer wait',
    waitAbout: (time: string, at: string) =>
      `It stands still with its heaters off for ${time} and begins at ${at} by itself. Press start as soon as the file is on the printer: each minute later moves the print by a minute. Nobody is there when it begins, so clear the plate, check the filament and close the door first.`,
    abOn: 'A/B test mode is on: normal and quiet take turns for the whole print, so quiet hours are not used.',
    otherDays: 'Other hours on some days',
    sameDays: 'Same as the other days',
    startOn: 'When they start on',
    noDay: 'No day',
    /** Said by a screen reader. `days` when only some have these hours, `number` when there are several. */
    window: (days: string | null, number: number | null) => `Quiet hours${days ? `, ${days}` : ''}${number === null ? '' : ` ${number}`}`,
    remove: (days: string | null, number: number | null) => `Remove quiet hours${days ? `, ${days}` : ''}${number === null ? '' : ` ${number}`}`,
    /** Around two fields for times: from, to, and what comes after them. */
    between: ['Quiet from', 'to', ''] as readonly [string, string, string],
    from: 'From',
    to: 'To',
    level: 'Level for these hours',
    asPicked: (level: string) => `${level}, as picked`,
    none: 'No quiet hours',
    add: 'Add quiet hours',
    drag: (margin: number) => `Drag the white bars to try another start or other hours. Quiet begins ${margin} minutes early and ends ${margin} minutes late, in case the print runs off the plan.`,
    fullSpeedBy: (by: string) => `Start by ${by} and it is done before your quiet hours, at full speed.`,
    useThat: 'Use that start',
    morning: (at: string) => `The printer's own start routine is loud, and Hush cannot soften it. You can press start now and let the print begin at ${at}, when your quiet hours are over.`,
    letWait: 'Let it wait',
    goodTime: 'When is a good time to start?',
  },

  starts: {
    none: 'Every start of the next day runs into your quiet hours.',
    all: 'No start of the next day adds any time.',
    free: (spans: readonly FreeStart[]) =>
      `No time is added when you start ${spans.map((span) => ('at' in span ? `at ${span.at}` : 'until' in span ? `by ${span.until}` : `from ${span.from} to ${span.to}`)).join(' or ')}.`,
    chart: 'Minutes added by start time.',
    start: (at: string) => `Start ${at}`,
    done: (at: string, late: boolean) => `done ${at}${late ? ', too late' : ''}`,
  },

  timeline: {
    label: 'The print on a clock',
    sliced: 'As sliced',
    own: 'Own',
    quietHours: 'Quiet hours',
    quiet: 'Quiet',
    fromTo: (what: string, from: string, to: string) => `${what} ${from} to ${to}`,
    /** Under the clock times below the bars. */
    pressStart: 'press start',
    now: 'now',
    begins: 'begins',
    start: 'start',
    pauses: 'pauses',
    layer: (layer: number) => `layer ${layer}`,
    standsStill: (time: string) => `Stands still for ${time}`,
    pausesAt: (layer: number) => `Pauses at layer ${layer}`,
    startUp: 'Start-up: heating and homing',
    layers: (what: string, from: number, to: number) => `${what}, layers ${from} to ${to}`,
    stretch: (what: string, from: string, to: string, time: string) => `${what}, ${from} to ${to} (${time})`,
    /** Names of what can be dragged, for a screen reader. */
    finishBy: 'Finish by',
    hoursBegin: 'Quiet hours begin',
    hoursEnd: 'Quiet hours end',
    startsAt: 'Print starts',
    nowAt: (at: string) => `now, ${at}`,
  },

  many: {
    watching: (folder: string) => `Watching ${folder},`,
    /** Null for limits of the owner's own. */
    files: (count: number, level: string | null) => `${plural(count, 'file', 'files')} in ${level === null ? 'your own limits' : `${level} mode`},`,
    makingOne: 'making one now.',
    makingNumber: (number: number) => `making number ${number}.`,
    nothingYet: 'nothing new yet.',
    made: (count: number) => `${plural(count, 'quiet file', 'quiet files')} made.`,
    allReady: 'all ready.',
    ready: (count: number) => `${formatNumber(count)} ready.`,
    folderAbout: (level: string | null) => `Export from your slicer into this folder and a quiet copy in ${level === null ? 'your own limits' : `${level} mode`} appears next to the file. It works while this page is open.`,
    total: (time: string, less: boolean) => `${time} ${less ? 'less' : 'more'} than as sliced, all together.`,
    planning: 'Each is planned move by move, one after the other.',
    saveAll: 'Save all',
    stop: 'Stop watching',
    other: 'Other files',
    tell: 'Tell me when one is ready',
    savedIn: (folder: string) => `Saved in ${folder}.`,
    saved: 'Saved.',
    notAllSaved: 'Not everything could be saved:',
    notSaved: (name: string) => `${name} could not be saved:`,
    fromExport: 'Quiet hours are placed as if a print starts when it is exported.',
    fromNow: 'Quiet hours are placed as if each print starts now.',
    fromThen: 'Quiet hours are placed as if each print starts at that time.',
    unreadable: 'The folder cannot be read.',
    yours: 'Your files',
    caption: 'Your files, with how long each takes as sliced and quiet',
    file: 'File',
    sliced: 'As sliced',
    quiet: 'Quiet',
    jolts: 'Jolts',
    quietFile: 'Quiet file',
    nothingExported: 'Nothing has been exported since you started watching.',
    before: (count: number) => `${plural(count, 'print file was', 'print files were')} there before.`,
    makeBefore: (count: number) => `Make ${count === 1 ? 'that one' : 'those'} quiet too`,
    order: 'Which one first',
    changesCount: 'Changes count from the next file on. Files made before stay as they are.',
    making: 'Making it',
    done: 'Saved',
    save: 'Save',
    waiting: 'Waiting',
    /** A message of the browser when a file is ready. */
    isReady: (name: string) => `${name} is ready`,
    noLonger: 'It takes no longer than as sliced.',
    longer: (time: string) => `It takes ${time} longer than as sliced.`,
    alreadyThere: (name: string) => `${name} is already there and Hush did not make it, so it was left alone.`,
  },

  queue: {
    most: (count: number) => `Up to ${count} prints can be put in order.`,
    /** `sooner` is null when no other order is better. */
    doneAt: (at: ReactNode, sooner: string | null): ReactNode => (
      <>
        Everything is done at {at}
        {sooner === null ? '. No other order is done sooner than the one you have.' : `, ${sooner} sooner than in the order you have.`} Nobody changes a plate in the quiet hours.
      </>
    ),
    times: (from: ReactNode, to: string): ReactNode => (
      <>
        {from} to {to}
      </>
    ),
    /** What the quiet hours do to one of them. */
    about: ({ quiet, longer, pauses, loudStart }: { quiet: string | null; longer: string | null; pauses: boolean; loudStart: boolean }) =>
      `${quiet === null ? 'full speed' : `quiet for ${quiet}${longer === null ? '' : `, ${longer} longer`}`}${pauses ? ', and pauses for you in the night' : ''}${loudStart ? ', with its loud start routine in the quiet hours' : ''}`,
    numbered: 'The files are made for these starts and numbered in this order.',
    oneStart: 'Make them all for one start again',
    makeEach: 'Make each file for its start',
    calendar: 'Put the starts in the calendar',
    left: (names: string) => `Left out: ${names}. A file with several plates is several prints, so open it by itself.`,
  },

  /** What the entries in the calendar say. */
  calendar: CALENDAR_ENGLISH,

  tiles: {
    simulated: 'Simulated',
    counted: 'Counted',
    speed: 'Top speed',
    accel: 'Acceleration',
    zAccel: 'Z acceleration',
    toolChanges: 'Tool changes slowed',
    changed: (from: string, to: string) => `from ${from} to ${to}`,
    unchanged: 'Whole print. No layer is quiet, so nothing was changed.',
    scope: { whole: 'Highest on the moves Hush controls.', quiet: 'Highest on the moves Hush controls, in the quiet stretches.' },
    notLowered: 'This level does not lower it.',
    stillReached: (value: string, unit: string) => `Moves Hush could not change reach ${value} ${unit}: see the list below.`,
    zReversals: (count: string) => `Counted over ${count} Z reversals.`,
    of: (some: string, all: string) => `${some} of ${all}`,
    noToolChanges: 'This print has no tool changes.',
    dock: (speeds: readonly string[]) => `Dock moves capped at ${speeds.join(' and ')} mm/s.`,
    dockFree: 'This level leaves dock moves as sliced.',
    avoided: (bands: string) => `Time at ${bands} mm/s, where your printer is loud`,
    avoidedAbout: 'In the quiet layers. What is left is the toolhead speeding up and slowing down through these speeds, and moves whose speed Hush does not set.',
  },

  replay: {
    title: 'What you will hear',
    sliced: 'As sliced',
    hush: 'With Hush',
    jolts: (count: number): string => (count === 1 ? 'jolt' : 'jolts'),
    where: { whole: 'In the layers of this print.', quiet: 'In the quiet layers.' },
    press: 'Press a layer to see and hear it.',
    picture: { whole: 'All of it prints quietly', quiet: 'In full colour: the quiet part' },
    layer: (layer: ReactNode, of: number, at: string): ReactNode => (
      <>
        Layer {layer} of {of}, {at}
      </>
    ),
    layerSaid: (layer: number, at: string, sliced: string, quiet: string) => `Layer ${layer}, ${at}: ${sliced} jolts as sliced, ${quiet} with Hush`,
    lines: 'What Hush changed in this layer, line by line',
    failed: 'This layer could not be replayed:',
    planning: 'Planning the layer.',
    perMinute: 'Jolts a minute',
    layers: (from: number, to: number) => (from === to ? `layer ${from}` : `layers ${from}–${to}`),
    asSliced: 'as sliced',
    leftAsSliced: 'left as sliced',
    withHush: 'with Hush',
  },

  lines: {
    about: (changed: string, all: string, layer: number) =>
      `${changed} of the ${all} lines of layer ${layer}. Where the nozzle goes, how much it extrudes and how hot it is stay exactly as sliced. In the file every changed line keeps its sliced values at its end, which is how Undo gives your file back byte for byte.`,
    show: 'Show',
    all: (count: string) => `All ${count}`,
    label: 'Changed lines',
    line: 'Line',
    sliced: 'As sliced',
    quiet: 'In the quiet file',
    words: 'In words',
    notThere: 'Not there',
    showAll: (count: string) => `Show all ${count}`,
    kinds: { speed: 'Speed', softness: 'Softer starts', bed: 'Bed', tool: 'Tool changes', fan: 'Fans', light: 'Light', screen: 'Screen' },
    /** A changed line in words. `change` is a number, or two with an arrow between them, with the unit. */
    edit: {
      ownSpeed: (speed: string) => `Its own speed again, ${speed} mm/s`,
      speed: (change: string) => `Speed ${change}`,
      accel: (change: string) => `Acceleration ${change}`,
      corners: (change: string) => `Speed through corners ${change}`,
      topForToolChange: (change: string) => `Top speed ${change}, for the tool change`,
      topAsBefore: (change: string) => `Top speed ${change}, as before it`,
      smoothing: 'Smoothing kept in proportion',
      accelLowered: 'Acceleration lowered',
      bedAccel: (change: string) => `Bed acceleration ${change}`,
      bedSpeed: (change: string) => `Bed speed ${change}`,
      sideFan: (change: string) => `Side fan ${change}`,
      partFan: (change: string) => `Part fan ${change}`,
      coverFan: (change: string) => `Top cover fan ${change}`,
      lightOff: 'Chamber light off',
      lightOn: 'Chamber light on again',
      progress: 'Progress and time left on the screen',
    },
  },

  video: {
    save: 'Save as video',
    silent: 'Silent. Pick a side above to have its motors in it.',
    heard: (side: string): string => `With the motors of ${side}.`,
    making: 'Making the video',
    takes: 'Making the video. It takes as long as it plays.',
    stop: 'Stop',
    left: (seconds: number): string => `${seconds} s left`,
    ready: (name: string): string => `The video: ${name}`,
    keep: (bytes: number): string => `Save, ${formatBytes(bytes)}`,
    discard: 'Discard',
    failed: 'The video could not be made:',
    /** From here on: in the picture of the video. */
    layer: (layer: number, of: number): string => `Layer ${layer} of ${of}`,
    partOfLayer: (layer: number, of: number): string => `Part of layer ${layer} of ${of}`,
    calculated: 'Calculated from the print file. Not a recording of a printer.',
    calculatedWithTones: 'Calculated from the print file, tones too. Not a recording of a printer.',
    slow: 'slow',
    fast: 'fast',
    done: (seconds: number): string => `done in ${seconds.toFixed(1)} s`,
  },

  from: {
    title: 'Where the jolts come from',
    whole: (jolts: string) => `The whole print as sliced: ${jolts} jolts.`,
    sources: Object.fromEntries(joltSources({}).map(({ id, name }) => [id, name])) as Record<JoltSource, string>,
    advice: 'Next time you slice it',
    noAdvice: 'This file already has the slicer settings that helped our test prints.',
    /** A setting of the slicer, by the names it has there. `hops` is how often the bed goes down and up again. */
    setting: ({ where, setting, value, why }: SliceAdvice, _hops: number): { where: string; setting: string; value: string; why: string } => ({ where: `${where}.`, setting: `${setting}:`, value, why }),
    savePreset: 'Save as a slicer preset',
    zHopByHand: 'Z-Hop is a setting of the printer, so set that one by hand.',
    tried: (settings: LinkTo): ReactNode => (
      <>
        On our seven test prints, hops over top surfaces only left the bed 78 to 100 % fewer moves. Concentric and combined infill together left 14 to 72 % fewer jolts, and Night took 2 to 18 % less time.{' '}
        {settings('All the settings we tried')}
      </>
    ),
    compare: 'Sliced it again? Compare the two files',
  },

  notChanged: {
    title: 'What Hush could not change',
    none: "The simulation found no move above this level's caps in the quiet stretches.",
    some: "These moves still run above this level's caps in the quiet stretches.",
    /** `said` is the engine's own sentence. */
    why: (_reason: AboveCapReason, said: string): string => said,
    howMuch: (moves: number, time: string, speed: string, accel: string) => `${plural(moves, 'move', 'moves')}, ${time} in total, up to ${speed} mm/s and ${accel} mm/s²`,
    fans: "The hotend, mainboard and power-supply fans are out of a file's reach as well, so Hush leaves them alone.",
  },

  charts: {
    withHush: (level: string) => `With Hush (${level})`,
    scope: { quiet: 'Quiet stretches only.', layers: 'All layers.', whole: 'Whole print.' },
    printCap: (speed: string) => `Print cap ${speed}`,
    travelCap: (speed: string) => `Travel cap ${speed}`,
    cap: (accel: string) => `Cap ${accel}`,
    loud: 'Loud here',
    speed: { title: 'Time at each speed', about: 'Simulated toolhead speed of every move, before and after.', quantity: 'Speed' },
    accel: { title: 'Time at each acceleration', about: 'Simulated time spent speeding up or slowing down, every move.', quantity: 'Acceleration' },
  },

  changes: {
    title: 'What was changed',
    nothing: 'Nothing. The quiet file is the same as the file you dropped.',
    loosened: (level: string) => `${level}, loosened`,
    edits: {
      feedRatesCapped: (count: number) => `${plural(count, 'move', 'moves')} given a lower speed`,
      accelLinesCapped: (count: number) => `${plural(count, 'acceleration setting', 'acceleration settings')} lowered`,
      toolChangesWrapped: (count: number) => `${plural(count, 'tool change', 'tool changes')} given a slower dock speed`,
      fanLinesCapped: (count: number) => `${plural(count, 'fan setting', 'fan settings')} capped`,
      coverFanLinesCapped: () => 'top cover fan slowed, if the printer has the cover',
      lightLinesAdded: (count: number) => `chamber light switched off${count > 1 ? ', and on again after the quiet hours' : ''}`,
      linesInserted: (count: number) => `${plural(count, 'line', 'lines')} added`,
      linesChanged: (count: number) => `${plural(count, 'line', 'lines')} changed in total`,
    } satisfies Partial<Record<keyof EditCounts, unknown>>,
    settings: (surface: boolean, auxFan: boolean, coverFan: boolean) =>
      `Made with "Protect surface finish" ${surface ? 'on' : 'off'}, "Limit the auxiliary fan" ${auxFan ? 'on' : 'off'} and "Quiet the top cover's fan" ${coverFan ? 'on' : 'off'}.`,
    marked: (
      <>
        Geometry, extrusion and temperatures are not touched. Every changed or added line is marked with a <code>; hush</code> comment, so you can search the file for them.
      </>
    ) as ReactNode,
  },

  warnings: {
    title: 'Warnings',
    none: 'None.',
    /** By the codes of the engine and of its simulator. English has none of its own: the engine speaks it. */
    engine: {} as Record<string, Warning>,
    simulator: {} as Record<string, Warning>,
  },

  proof: {
    title: 'Still your print',
    lede: 'The quiet file is held against your sliced one, line by line, by a part of Hush that shares no code with the part that made it.',
    checking: 'Checking every line.',
    failed: 'It could not be checked:',
    broken: 'Do not print this file. Something in it is not as it should be:',
    noUndo: 'Undo does not give your sliced file back.',
    /** What is wrong, by the code of the rule that does not hold. English has none of its own. */
    violations: {} as Record<string, string>,
    /** Each with its beginning, which stands out. */
    lines: (proof: FileProof, duration: (seconds: number) => string): Array<readonly [string, string]> =>
      proofLines(proof, duration).map((line) => {
        const [head = '', ...rest] = line.split(/(?<=[:,]) /);
        return [head, rest.join(' ')] as const;
      }),
    check: 'Check it now',
  },

  switches: {
    title: (count: number) => `${count === 1 ? 'The one mode switch' : `All ${count} mode switches`}, with layer and height`,
    caption: 'Mode switches. Times are predicted.',
    clock: 'Clock time',
    layer: 'Layer',
    height: 'Height',
    change: 'Change',
    fromTo: (from: string, to: string) => `${from} to ${to}`,
    note: (margin: number) => `The level only changes between layers. A layer that touches the quiet hours, with a ${margin} minute margin on each side, is printed quiet.`,
  },

  foot: {
    picture: 'Save as a picture',
    calendar: 'Put it in the calendar',
    follow: 'Follow it on your phone',
    report: 'Copy the report as text',
    about: (firmware: string) => `Simulated with the motion planner from firmware ${firmware}. Heating and settling waits are estimates. Hush does not predict sound levels.`,
    estimate: (slicer: string, hush: string) => `The slicer's own estimate for this file was ${slicer}. Hush predicts ${hush} as sliced, by planning every move the way the firmware does.`,
  },

  plain: {
    already: 'Your quiet file is plain G-code already.',
    plate: (several: boolean): string => (several ? 'The download button saves the plate shown that way.' : 'The download button saves it that way.'),
    whole: 'Save the whole .gcode.3mf too',
  },

  follow: {
    title: 'Follow this print on your phone',
    about: 'Scan the code when you start the print. The page then says how long it stays quiet and when it is done, on your bedside table too. It needs no connection to the printer.',
    note: 'The plan is in the part of the link after the # sign, which browsers do not send to the server.',
    code: 'QR code that opens a page to follow this print',
  },

  meter: {
    title: 'Measure this print with a phone',
    open: (
      <>
        <strong>Open this link on your phone.</strong> Scanning the code is the quick way. It opens the noise meter with this print's schedule, so the meter knows which blocks are quiet and which are normal.
      </>
    ) as ReactNode,
    tap: (
      <>
        <strong>Print the quiet file, and tap once</strong> on the phone when the nozzle starts the first layer.
      </>
    ) as ReactNode,
    leave: (
      <>
        <strong>Leave the phone about 1 m from the printer</strong> until the print ends, and keep the room as it is.
      </>
    ) as ReactNode,
    note: 'The schedule is in the part of the link after the # sign. Browsers keep that part to themselves: it is not sent to the server.',
    plan: (normal: number, quiet: number, level: string) => `The block plan: ${normal} normal and ${quiet} ${level}`,
    caption: 'Blocks of the A/B test, in print order. Times are predicted.',
    block: 'Block',
    mode: 'Mode',
    starts: 'Starts after',
    lasts: 'Lasts',
    layers: 'Layers',
    times: 'Predicted times from the start of the print, as hours, minutes and seconds. The layers before the first block print as sliced.',
    code: "QR code that opens the noise meter with this print's schedule",
  },

  night: {
    title: 'Log the night with a phone by your bed',
    about: 'Open this link on the phone. It writes down how loud the night is, and shows in the morning when it was loudest and which layer was printing then. Levels only, no audio, and they stay on the phone.',
    code: "Link to the night log with this print's schedule",
  },
};

export type ToolTexts = typeof en;
