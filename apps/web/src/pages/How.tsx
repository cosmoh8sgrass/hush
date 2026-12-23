import type { ReactNode } from 'react';
import { LEVELS, STOCK } from '@u1-hush/core';
import type { QuietPolicy } from '@u1-hush/core';
import { REPO_URL } from '../components/Chrome';
import { Contents } from '../components/Contents';
import { PageTop } from '../components/PageTop';
import { PrintSteps } from '../components/PrintSteps';
import { LEVEL_LOOK, QUIET_LEVELS } from '../lib/levels';
import { formatNumber } from '../lib/format';
import {
  DOCK_FAST_MOVE_SPEED,
  SLICED_XY_ACCEL,
  formatKiloHertzRange,
  formatShare,
  fullStepRate,
} from '../lib/physics';
import { PATHS } from '../lib/route';

const EVIDENCE_URL = `${REPO_URL}/blob/main/verify/EVIDENCE.md`;
const WHY_URL = `${REPO_URL}/blob/main/docs/WHY-QUIETER.md`;
const HELP_URL = `${REPO_URL}/blob/main/docs/HELP.md`;
const DOCK_URL = `${REPO_URL}/blob/main/firmware/README.md#softer-tool-changes-optional`;

interface Source {
  source: string;
  hear: string;
  cause: ReactNode;
  command: ReactNode;
}

/** The two tables of docs/ARCHITECTURE.md, joined on the noise source. */
const SOURCES: Source[] = [
  {
    source: 'Fast XY motion',
    hear: 'Motor and belt whine',
    cause: 'Stock profiles travel at 500 mm/s and accelerate at 10,000 mm/s².',
    command: (
      <>
        <code>F</code> on each move for speed. <code>SET_VELOCITY_LIMIT ACCEL=… ACCEL_TO_DECEL=…</code> for acceleration.{' '}
        <code>SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=…</code> for corners.
      </>
    ),
  },
  {
    source: 'Z-hop',
    hear: 'A thump on every hop',
    cause: (
      <>
        The bed reverses direction at <code>max_z_accel 500</code>. Snapmaker's wiki recommends 200.
      </>
    ),
    command: (
      <>
        <code>SET_MAX_Z_ACCEL A=…</code> and <code>SET_MAX_Z_VELOCITY V=…</code>
      </>
    ),
  },
  {
    source: 'Tool change',
    hear: 'A clunk at the dock',
    cause: (
      <>
        Dock moves run at <code>fast_move_speed 400</code>.
      </>
    ),
    command: (
      <>
        <code>SET_VELOCITY_LIMIT VELOCITY=…</code> around the <code>T&lt;n&gt;</code> line. The firmware builds every move
        with the lower of its own speed and this limit, so its dock moves slow down too.
      </>
    ),
  },
  {
    source: 'Fans',
    hear: 'A constant rush',
    cause: 'Part fan at 100 %, the auxiliary (cavity) fan and the top-cover exhaust.',
    command: (
      <>
        <code>M106 P2 S…</code> for the auxiliary fan and <code>SET_PURIFIER_MODE … FAN_SPEED=…</code> for the top cover's,
        which every Snapmaker profile starts at 60 %. Hush lowers where that fan starts; the firmware still turns it up when
        the chamber gets warm. The part fan (<code>M106 S…</code>) is left as sliced, because less cooling changes print
        quality.
      </>
    ),
  },
];

const LEVERS: Array<{ lever: string; command: ReactNode; where: string }> = [
  { lever: 'Print and travel speed', command: <code>F</code>, where: 'Standard G-code, on each move' },
  {
    lever: 'XY acceleration',
    command: <code>SET_VELOCITY_LIMIT ACCEL=… ACCEL_TO_DECEL=…</code>,
    where: 'klippy/toolhead.py, cmd_SET_VELOCITY_LIMIT. This is the line the slicer itself writes.',
  },
  {
    lever: 'Corner speed',
    command: <code>SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=…</code>,
    where: 'klippy/toolhead.py, cmd_SET_VELOCITY_LIMIT',
  },
  {
    lever: 'Dock travel speed in a tool change',
    command: <code>SET_VELOCITY_LIMIT VELOCITY=…</code>,
    where: 'klippy/toolhead.py, Move.__init__; klippy/kinematics/extruder.py, _cmd_SWITCH_EXTRUDER',
  },
  {
    lever: 'Z acceleration and Z speed',
    command: (
      <>
        <code>SET_MAX_Z_ACCEL A=…</code>, <code>SET_MAX_Z_VELOCITY V=…</code>
      </>
    ),
    where: 'klippy/toolhead.py, added by Snapmaker',
  },
  {
    lever: 'Part fan, auxiliary fan',
    command: (
      <>
        <code>M106 S…</code>, <code>M106 P2 S…</code>
      </>
    ),
    where: 'klippy/extras/fan.py',
  },
  {
    lever: "The top cover's fan",
    command: <code>SET_PURIFIER_MODE MODE=1 … FAN_SPEED=…</code>,
    where: 'klippy/extras/purifier.py, _setup_cool_chamber_mode and _handle_cool_chamber_mode',
  },
];

interface WhyRow {
  label: string;
  unit: string;
  hint: string;
  /** `null` is the stock printer running the file as sliced. */
  cell: (policy: QuietPolicy | null) => string;
}

const travelSpeed = (policy: QuietPolicy | null): number => policy?.travelSpeed ?? STOCK.maxVelocity;

/** Read from the engine's `LEVELS`, so the page cannot drift from the caps Hush writes. */
const WHY_ROWS: WhyRow[] = [
  {
    label: 'Travel speed',
    unit: 'mm/s',
    hint: 'Moves that do not extrude',
    cell: (p) => formatNumber(travelSpeed(p)),
  },
  {
    label: 'Motor full steps per second',
    unit: 'kHz',
    hint: 'At that speed: along X or Y, then on a diagonal',
    cell: (p) => formatKiloHertzRange(fullStepRate(travelSpeed(p))),
  },
  {
    label: 'Hardest push at an XY start or stop',
    unit: '× stock',
    hint: `Mass × XY acceleration, ${formatNumber(SLICED_XY_ACCEL)} mm/s² as sliced`,
    cell: (p) => formatShare(p?.accel ?? SLICED_XY_ACCEL, SLICED_XY_ACCEL),
  },
  {
    label: 'Kick at a square corner',
    unit: '× stock',
    hint: `In proportion to corner speed, ${STOCK.squareCornerVelocity} mm/s stock`,
    cell: (p) => formatShare(p?.squareCornerVelocity ?? STOCK.squareCornerVelocity, STOCK.squareCornerVelocity),
  },
  {
    label: 'Push at a Z start or stop',
    unit: '× stock',
    hint: `Bed mass × Z acceleration, ${STOCK.maxZAccel} mm/s² stock`,
    cell: (p) => formatShare(p?.zAccel ?? STOCK.maxZAccel, STOCK.maxZAccel),
  },
  {
    label: 'Dock fast moves',
    unit: 'mm/s',
    hint: 'Their acceleration stays at 5,000 mm/s²',
    cell: (p) => formatNumber(p?.dockSpeed ?? DOCK_FAST_MOVE_SPEED),
  },
];

function WhyQuieter() {
  return (
    <section aria-labelledby="why-title">
      <h2 id="why-title">Why slower is quieter</h2>
      <p>
        Nobody has measured a U1 running Hush yet, so this section claims no decibels. It shows what each cap changes in
        the machine, with numbers that follow exactly from the printer's own configuration (<code>lava/printer.cfg</code>{' '}
        in firmware 2.2.0). The mass of the moving parts is not published, so forces are shown as a share of stock: the
        mass cancels.
      </p>
      <div className="table-scroll">
        <table className="data-table caps-table why-table">
          <caption className="sr-only">What each level changes in the machine, against the stock printer</caption>
          <thead>
            <tr>
              <th scope="col">What changes</th>
              <th scope="col" className="num">
                <span className="legend__swatch level-fill--normal" aria-hidden="true" /> Stock
              </th>
              {QUIET_LEVELS.map((id) => (
                <th key={id} scope="col" className="num">
                  <span className={`legend__swatch level-fill--${id}`} aria-hidden="true" /> {LEVEL_LOOK[id].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WHY_ROWS.map((row) => (
              <tr key={row.label}>
                <th scope="row">
                  {row.label}
                  <span className="unit"> {row.unit}</span>
                  <span className="caps-table__hint">{row.hint}</span>
                </th>
                <td className="num" data-label="Stock">
                  {row.cell(null)}
                </td>
                {QUIET_LEVELS.map((id) => (
                  <td key={id} className="num" data-label={LEVEL_LOOK[id].name}>
                    {row.cell(LEVELS[id])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="definition-list">
        <div>
          <dt>Pitch</dt>
          <dd>
            One motor turn moves the belt 40 mm in 200 full steps, so a motor makes 5 full steps per millimetre. On a
            CoreXY a diagonal move turns one motor √2 times faster than the nozzle. At the stock 500 mm/s that is 2,500 to
            3,500 steps a second, inside the 1 to 5 kHz band where hearing is most sensitive (the ISO 226 equal-loudness
            contours). Night moves it down to {formatKiloHertzRange(fullStepRate(travelSpeed(LEVELS.night)))} kHz. Which
            tone owners hear most has not been measured, but every tone tied to a motor's turning moves with its speed.
          </dd>
        </div>
        <div>
          <dt>Push</dt>
          <dd>
            Every start and stop pushes the moving parts with mass × acceleration, and the frame takes the same push back.
            The sliced file sets acceleration again at every change of feature: 2,024 times in the four-colour sample, 879
            of them to 10,000 mm/s². Hush lowers every line above the level's cap to the cap, so the hardest pushes shrink
            by the share in the table.
          </dd>
        </div>
        <div>
          <dt>Corners</dt>
          <dd>
            Klipper takes a 90° corner at the square corner velocity and changes direction there at once. The kick is in
            proportion to that speed, so a lower corner speed shrinks it by the same share wherever the corner limit is
            the one in force.
          </dd>
        </div>
        <div>
          <dt>Z thump</dt>
          <dd>
            Snapmaker's wiki says the Z motor "generates an instantaneous reverse force during fast direction changes",
            which reaches the plastic base, and recommends 200 mm/s² instead of 500. That force is the bed's mass × Z
            acceleration. For the stock profile's 0.4 mm hop only the acceleration cap matters: at each level's Z
            acceleration the hop never reaches that level's Z speed cap.
          </dd>
        </div>
        <div>
          <dt>Tool changes</dt>
          <dd>
            The dock's fast moves slow from 400 mm/s to the level's dock speed. In the firmware, 3.04 s of dock motion
            becomes 3.89 s at 200 mm/s. Their acceleration (<code>switch_accel 5000</code>) and the 10,000 mm/s² inside
            each toolhead's first purge are set in the printer's configuration, and a print file cannot change them. The
            10 mm/s grab is already slower than any cap. Owners with Advanced Mode can halve the dock's acceleration with{' '}
            <a href={DOCK_URL} rel="noreferrer">
              an optional config file
            </a>
            .
          </dd>
        </div>
        <div>
          <dt>The cost</dt>
          <dd>
            On the four-colour sample, motion time grows by 10.5 % at Evening, 29.9 % at Night and 62.3 % at Silent. Time
            grows less than speed falls, because much of a print never reaches the caps.
          </dd>
        </div>
        <div>
          <dt>How to check it</dt>
          <dd>
            Print the <a href={`#${PATHS.test}`}>ready-made test</a>: it alternates normal and quiet blocks, and the{' '}
            <a href={`#${PATHS.meter}`}>noise meter</a> on a phone 1 m away reports quiet minus normal with its margin. If the whine is a motor tone, a spectrum app will also show its pitch
            drop in the quiet blocks, in step with the travel speed.
          </dd>
        </div>
      </dl>
      <p>
        <a href={WHY_URL} rel="noreferrer">
          Read the full derivation, with every source line
        </a>
        .
      </p>
    </section>
  );
}

export function HowPage() {
  return (
    <>
      <PageTop
        title="How it works"
        lede="Hush reads a sliced file, works out how the printer will move, and rewrites the parts that make noise. This page says what it changes, how it knows, and where its limits are."
      />
      <article className="page prose">
        <Contents />
        <div className="prose__text">

          <section>
            <h2>Four noise sources, and the command for each</h2>
            <p>
              Every command below is in Snapmaker's own firmware, release 2.2.0 (the <code>u1-klipper</code> fork of Klipper,
              commit <code>ec74215</code>). They work on a stock printer.
            </p>
            <div className="table-scroll">
              <table className="data-table stack-table">
                <caption className="sr-only">Each noise source, what causes it and what Hush writes against it</caption>
                <thead>
                  <tr>
                    <th scope="col">Source</th>
                    <th scope="col">What owners hear</th>
                    <th scope="col">Cause</th>
                    <th scope="col">What Hush writes</th>
                  </tr>
                </thead>
                <tbody>
                  {SOURCES.map((row) => (
                    <tr key={row.source}>
                      <th scope="row">{row.source}</th>
                      <td data-label="What owners hear">{row.hear}</td>
                      <td data-label="Cause">{row.cause}</td>
                      <td data-label="What Hush writes">{row.command}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3>Where each command lives in the firmware</h3>
            <div className="table-scroll">
              <table className="data-table stack-table commands-table">
                <caption className="sr-only">Each command and the firmware file that reads it</caption>
                <thead>
                  <tr>
                    <th scope="col">Lever</th>
                    <th scope="col">Command</th>
                    <th scope="col">Source file</th>
                  </tr>
                </thead>
                <tbody>
                  {LEVERS.map((row) => (
                    <tr key={row.lever}>
                      <th scope="row">{row.lever}</th>
                      <td data-label="Command">{row.command}</td>
                      <td data-label="Source file">{row.where}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              A file cannot control everything on stock firmware. The acceleration inside the tool-change routine (
              <code>switch_accel 5000</code>) is set in the printer's configuration. The fan burst before a tool change, and
              the hotend, mainboard and power-supply fans, are out of reach too. Hush does not change them and does not claim
              to. The tool-change acceleration can be lowered from the printer's side instead, with{' '}
              <a href={DOCK_URL} rel="noreferrer">
                an optional config file
              </a>{' '}
              for owners with Advanced Mode (checked in the firmware's code, not yet on a printer).
            </p>
          </section>

          <WhyQuieter />

          <section>
            <h2>What Hush rewrites</h2>
            <p>The rewriter changes as little as it can. It never changes the shape of the part or how much plastic is extruded.</p>
            <ol>
              <li>
                <strong>Speed.</strong> The feed rate on each move is capped. Nothing is left behind in the firmware, so a
                cancelled print needs no clean-up for speed.
              </li>
              <li>
                <strong>Acceleration.</strong> The slicer's own acceleration lines are lowered, keeping their ratio.
              </li>
              <li>
                <strong>Dock speed.</strong> A speed limit is placed just before each tool change and removed straight after
                it.
              </li>
              <li>
                <strong>Z limits and corner speed.</strong> These are set when a quiet stretch starts and put back when it
                ends, and again before the end of the print.
              </li>
              <li>
                <strong>Left alone.</strong> Retractions and primes, temperatures, flow, pressure advance, and the comments
                the firmware reads.
              </li>
              <li>
                <strong>Marked.</strong> Every changed or added line carries a <code>; hush</code> comment, and the file's
                header gains a block that describes the plan. You can read exactly what was done.
              </li>
              <li>
                <strong>3MF files.</strong> The G-code inside is replaced and its checksum is rewritten in the form the
                firmware checks, so the printer accepts the file.
              </li>
            </ol>
            <p>
              With <strong>Protect surface finish</strong> on, outer walls keep their sliced speed and acceleration, so they
              stay as loud as sliced. It is on to start with when only your quiet hours are slowed, because a slowed outer
              wall next to an untouched one can show as a change in sheen. For a whole print it starts off.
            </p>
          </section>

          <section>
            <h2>How the time is predicted</h2>
            <p>
              Hush does not use a slicer-style estimate. It plans every move with the same maths the firmware uses: the
              look-ahead queue, the speed carried through each corner, the acceleration ramps, and the Z and extruder limits.
              Tool changes are timed by replaying the firmware's own dock sequence.
            </p>
            <p>
              For quiet hours, the file is planned once at each level. A clock then walks the layers in order, and a layer
              that touches a quiet window is printed quiet. The finished file is planned once more, and that last prediction
              is the one you see.
            </p>
            <p>
              With a time to keep to, a print that would be late gets its limits raised, all of them together and by no more
              than it needs. Hush makes the file, plans it, and tries again until it ends just before the time you gave.
            </p>
            <p>
              Some waits are not in the file: heating, and sensors settling after a tool change. Those are estimates, and the
              result says so.
            </p>
          </section>

          <section aria-labelledby="evidence-title">
            <h2 id="evidence-title">What has been checked</h2>
            <p>
              The project runs Snapmaker's own firmware code on a computer, with no printer attached: <code>u1-klipper</code>{' '}
              at the firmware 2.2.0 commit, in Docker, with the configuration Snapmaker ships. That is how these were
              measured.
            </p>
            <ul>
              <li>
                <strong>The firmware accepts the quiet files.</strong> Every Hush output tested was accepted by Snapmaker's
                firmware code, with no errors.
              </li>
              <li>
                <strong>The predicted time is the firmware's time.</strong> On the four-colour sample at Silent, a 91-minute
                print, Hush's predicted print time was within 0.35 seconds of the firmware's own planner.
              </li>
            </ul>
            <p>
              <a href={EVIDENCE_URL} rel="noreferrer">
                Read the evidence, with every table and how to run it again
              </a>
              .
            </p>
            <h3>Not checked yet</h3>
            <ul>
              <li>
                <strong>Sound.</strong> No decibel figure is claimed, because nothing has been measured on a real printer yet.
                Owners can measure their own printer with the <a href={`#${PATHS.meter}`}>noise meter</a>, and results will
                be published with the project.
              </li>
              <li>
                <strong>The level numbers.</strong> The caps in each level are starting values taken from Snapmaker's wiki
                and owner reports. They become measured values as readings come in.
              </li>
              <li>
                <strong>Waits.</strong> Heating and settling times are modelled, not simulated.
              </li>
              <li>
                <strong>Print quality.</strong> Slower moves and lower acceleration are within what the slicer and firmware
                allow, but Hush has no way to inspect a finished part.
              </li>
            </ul>
          </section>

          <section aria-labelledby="print-title">
            <h2 id="print-title">How to print the quiet file</h2>
            <PrintSteps
              timed={false}
              plainFile={
                <>
                  A quiet <code>.gcode</code> file is ready as it is. For a <code>.gcode.3mf</code>, the result has a button
                  that saves its plate as plain G-code.
                </>
              }
            />
            <p>
              With quiet hours, start the print close to the start time you gave Hush. Hush can also put the file on the
              printer for you when it runs on your own computer: see <a href={`#${PATHS.printer}`}>On the printer</a>.
            </p>
          </section>

          <section>
            <h2>Limits</h2>
            <dl className="definition-list">
              <div>
                <dt>Cancelled prints</dt>
                <dd>
                  The firmware keeps a speed limit, corner speed and the Z limits until they are set again or it restarts.
                  Hush keeps that exposure small. Speed leaves nothing behind. The speed limit for dock moves exists only for
                  the seconds of a tool change. The Z limits it can leave behind are the ones Snapmaker's wiki recommends
                  anyway. The <a href={`#${PATHS.printer}`}>restore lines</a> put the stock values back by hand.
                </dd>
              </div>
              <div>
                <dt>Clock drift</dt>
                <dd>
                  Quiet hours are placed using predicted time from the start time you give. A real print drifts from the
                  prediction, so a 10 minute margin is added on both sides of each quiet window. If you start much later than
                  you said, run the file through Hush again.
                </dd>
              </div>
              <div>
                <dt>Changes happen at layer boundaries</dt>
                <dd>
                  The mode never changes in the middle of a layer. A layer that would cross into quiet hours is printed
                  quiet from its start.
                </dd>
              </div>
              <div>
                <dt>Other printers</dt>
                <dd>
                  Hush refuses a file that was not sliced for a Snapmaker U1, unless you tell it to go on. Its commands and
                  its predicted times assume U1 firmware.
                </dd>
              </div>
              <div>
                <dt>Files already processed</dt>
                <dd>
                  Hush recognises its own header block and plans again from the original values recorded in the{' '}
                  <code>; hush</code> comments, so running a file twice does not slow it twice.
                </dd>
              </div>
            </dl>
            <p>
              Something else went wrong?{' '}
              <a href={HELP_URL} rel="noreferrer">
                Find it by what you see
              </a>
              . Looking for another way to print quietly? <a href={`#${PATHS.compare}`}>Here they are side by side</a>.
            </p>
          </section>

          <section>
            <h2>Privacy</h2>
            <p>
              Your file is opened, planned and rewritten inside this browser tab. The site is plain files with no server code
              behind it, so there is nothing there that could receive a file.
            </p>
            <p>
              You can check that the page sends your file nowhere. With every page the site sends a security policy header
              that lets the page connect only to the site it came from, and the browser blocks any other connection. Your
              browser's developer tools show it as <code>Content-Security-Policy</code>, with <code>connect-src 'self'</code>
              . There are no analytics and no cookies.
            </p>
            <p>
              Hush is free software under the GPL-3.0-or-later licence.{' '}
              <a href={REPO_URL} rel="noreferrer">
                Read the source
              </a>
              .
            </p>
          </section>
        </div>
      </article>
    </>
  );
}
