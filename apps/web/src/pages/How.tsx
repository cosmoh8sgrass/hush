import type { ReactNode } from 'react';
import { REPO_URL } from '../components/Chrome';
import { PrintSteps } from '../components/PrintSteps';
import { PATHS } from '../lib/route';

const EVIDENCE_URL = `${REPO_URL}/blob/main/verify/EVIDENCE.md`;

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
        <code>M106 P2 S…</code> for the auxiliary fan. The part fan (<code>M106 S…</code>) is left as sliced, because less
        cooling changes print quality.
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
];

export function HowPage() {
  return (
    <article className="page page--narrow prose">
      <header className="page__head">
        <h1>How it works</h1>
        <p className="lede">
          Hush reads a sliced file, works out how the printer will move, and rewrites the parts that make noise during
          your quiet hours. This page says what it changes, how it knows, and where its limits are.
        </p>
      </header>

      <section>
        <h2>Four noise sources, and the command for each</h2>
        <p>
          Every command below is in Snapmaker's own firmware, release 2.2.0 (the <code>u1-klipper</code> fork of Klipper,
          commit <code>ec74215</code>). They work on a stock printer.
        </p>
        <div className="table-scroll">
          <table className="data-table stack-table">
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
          to.
        </p>
      </section>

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
          that touches a quiet window is printed quiet. With a finish-by time, Hush uses the quietest level that still
          finishes in time and says so if none does. The finished file is planned once more, and that last prediction is
          the one you see.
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
    </article>
  );
}
