import type { ReactNode } from 'react';
import { REPO_URL } from '../components/Chrome';
import { CodeBlock } from '../components/CodeBlock';
import { Contents } from '../components/Contents';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { PATHS } from '../lib/route';
import { FilesOnPrinter } from '../printer/FilesOnPrinter';
import { LOCAL_MODE } from '../printer/local';
import { NightHoursCard } from '../printer/NightHours';
import { NightsSoFar } from '../printer/NightsSoFar';
import { NowSection } from '../printer/NowPanel';
import { UntestedTag } from '../printer/PrinterAddress';
import '../styles/printer.css';

const MACRO_NOTES_URL = `${REPO_URL}/blob/main/firmware/README.md`;
const RELEASE_NOTES_URL = 'https://wiki.snapmaker.com/en/snapmaker_u1/firmware/release_notes/v220';
const RANGE_URL = `${REPO_URL}/blob/main/docs/WHY-QUIETER.md#snapmakers-own-compensation-and-the-speeds-it-is-tuned-at`;
const SMART_HOME_URL = `${REPO_URL}/blob/main/docs/SMART-HOME.md`;
const CLI_URL = `${REPO_URL}/tree/main/packages/cli`;

const CONSOLE_LINES = ['SET_VELOCITY_LIMIT VELOCITY=200', 'SET_MAX_Z_ACCEL A=200', 'SET_MAX_Z_VELOCITY V=15'];
const RESTORE_LINES = ['SET_VELOCITY_LIMIT VELOCITY=500', 'SET_MAX_Z_ACCEL A=500', 'SET_MAX_Z_VELOCITY V=30'];

/** Wording follows the macro descriptions in firmware/hush.cfg. */
const MACROS: Array<{ command: string; does: ReactNode }> = [
  {
    command: 'HUSH_NIGHT START=22:00 END=07:00',
    does: (
      <>
        Night hours, by the printer's own clock. Add <code>LEVEL=</code> for another level. <code>HUSH_NIGHT HOURS="19:00-22:00=evening,22:00-07:00=silent"</code> sets
        several. <code>HUSH_NIGHT OFF=1</code> ends them. Typed by hand they last until the firmware restarts; the ones in the file stay.
      </>
    ),
  },
  {
    command: 'HUSH',
    does: (
      <>
        Quiet mode on, for the running print or for the next one if nothing is printing. It uses Night unless you add{' '}
        <code>LEVEL=evening</code> or <code>LEVEL=silent</code>. <code>HUSH UNTIL=07:00</code> keeps it on until seven, print after print.
      </>
    ),
  },
  {
    command: 'HUSH ACCEL=3000 VELOCITY=250',
    does: (
      <>
        Limits of your own, to try out while you listen. The answer says how to keep them. After that they are <code>LEVEL=own</code>.
      </>
    ),
  },
  {
    command: 'HUSH_OFF',
    does: (
      <>
        Quiet mode off. Limits go back to what the print last asked for. During night hours it means not tonight. <code>HUSH_OFF UNTIL=22:00</code> means loud until ten,
        and quiet after that.
      </>
    ),
  },
  {
    command: 'HUSH_TOGGLE',
    does: 'Off if quiet mode is on, on if it is off. One button for Fluidd or a smart-home switch.',
  },
  {
    command: 'HUSH_IN MINUTES=90 FOR=480',
    does: (
      <>
        Quiet mode on in 90 minutes, and off 480 minutes after that. Without <code>FOR</code> it stays on until the print
        ends or you type <code>HUSH_OFF</code>.
      </>
    ),
  },
  {
    command: 'HUSH_STATUS',
    does: 'Says what quiet mode is doing, why it is waiting if it is, which night hours are set, and whether Motor Vibration Compensation is calibrated.',
  },
  {
    command: 'HUSH_CANCEL_TIMERS',
    does: (
      <>
        Removes a pending <code>HUSH_IN</code> timer. Quiet mode itself stays as it is.
      </>
    ),
  },
];

/** The installers are files of the site (public/install.ps1 and public/install.sh). */
const INSTALL = [
  { id: 'windows', where: 'Windows, in PowerShell', line: 'irm https://u1-hush.cosmocodm2518.workers.dev/install.ps1 | iex' },
  { id: 'unix', where: 'Mac and Linux, in a terminal', line: 'curl -fsSL https://u1-hush.cosmocodm2518.workers.dev/install.sh | sh' },
];

/** The hosted page may not connect to a printer, so it says how to get the copy that can. */
function HostedLocalModeNote() {
  return (
    <>
      <p>
        When Hush runs on your own computer, this page shows what the printer is doing and why it is quiet or not, switches quiet mode with one press, sets the night hours, and
        puts a quiet file on the printer. One line installs it, for you only and without administrator rights:
      </p>
      {INSTALL.map(({ id, where, line }) => (
        <div key={id} className="install-line">
          <h3>{where}</h3>
          <CodeBlock lines={[line]} label={`Install Hush on ${where}`} />
        </div>
      ))}
      <p>
        Then run <code>hush ui</code> on a computer on the same network as the printer. It opens this same page with the controls switched on. <code>hush ui --lan</code> opens
        it to your phone too. The line downloads{' '}
        <a href={CLI_URL} rel="noreferrer">
          the command-line tool
        </a>{' '}
        from its newest release, checks it against the release's checksum and says how to take it out again.
      </p>
      <p>
        This copy cannot do that, on purpose. It may only connect to the site it came from, which is how it keeps your print files in your browser. The printer would refuse
        it as well: it only answers web pages from a short list of addresses, and this site is not on that list.
      </p>
    </>
  );
}

export function PrinterPage() {
  return (
    <>
      <PageTop
        title="On the printer"
        lede="Give the printer your night hours once. Every print in them runs quiet, with no file to process and nothing to type."
      />
      <article className="page prose">
        <Contents />
        <div className="prose__text">
          {LOCAL_MODE ? (
            <section aria-labelledby="now-title">
              <h2 id="now-title">
                Right now <UntestedTag />
              </h2>
              <p>What the printer is doing, and a switch for quiet mode. It never starts or stops a print.</p>
              <NowSection />
            </section>
          ) : null}

          {LOCAL_MODE ? (
            <section aria-labelledby="files-title">
              <h2 id="files-title">
                Quiet a file that is on the printer <UntestedTag />
              </h2>
              <p>
                For a print you sent there already. Hush fetches it, makes it quiet in this browser and puts the copy next to it. Starting it stays with you, on the
                touchscreen.
              </p>
              <FilesOnPrinter />
            </section>
          ) : null}

          <section aria-labelledby="night-title">
            <h2 id="night-title">
              Quiet every night <UntestedTag />
            </h2>
            <p>
              Snapmaker's firmware runs small programs called macros. Hush adds one that reads the printer's clock. When your night hours begin it holds speed and
              acceleration down, from the first layer on, and when they end it lets go. Files are printed as you sliced them, so this also works when you print straight from
              Snapmaker Orca.
            </p>
            <NightHoursCard />
            <Notice tone="warning" title="Checked on Snapmaker's firmware, not yet on a real U1.">
              The installation, the clock and a quiet print were run on Snapmaker's own Klipper and Moonraker software in a simulated printer. No motor has moved yet. For the
              first night, stay near the printer until the first layers are down.
            </Notice>
          </section>

          {LOCAL_MODE ? (
            <section aria-labelledby="nights-title">
              <h2 id="nights-title">
                Your nights so far <UntestedTag />
              </h2>
              <p>Which prints ran in quiet hours, and how many of them were quiet, as far as the printer's own record tells.</p>
              <NightsSoFar />
            </section>
          ) : null}

          <section>
            <h2>Run Snapmaker's own calibration too</h2>
            <p>
              Firmware 2.2.0 added <strong>Motor Vibration Compensation</strong>, which corrects the timing of the X and Y motors' steps to shake the printer less. It{' '}
              <a href={RELEASE_NOTES_URL} rel="noreferrer">
                stays off until you calibrate it
              </a>
              : on the touchscreen, <strong>Settings</strong>, then <strong>Device Calibration</strong>. Once is enough.
            </p>
            <p>
              It and Hush help each other. The calibration tests the motors at up to 290 mm/s. A stock four-colour print covers a third of its distance with a motor turning
              faster than that. At Night and Silent, none of it.{' '}
              <a href={RANGE_URL} rel="noreferrer">
                Where these figures come from
              </a>
              . What either one does to the sound of a real U1 is not measured yet.
            </p>
          </section>

          <section>
            <h2>Which one to use</h2>
            <ul>
              <li>
                <strong>Night hours on the printer</strong> when you want every night quiet and do not want to think about it again.
              </li>
              <li>
                <strong>A quiet file</strong> when you want to know the finish time first, slow print moves and travel separately, or install nothing.
              </li>
              <li>
                <strong><a href={`#${PATHS.quiet}`}>Presets for Snapmaker Orca</a></strong> when you want a quiet print straight from the slicer, all the way through. They slow the
                toolhead, and leave the bed and the tool changes mostly as they are.
              </li>
              <li>
                <strong>The console lines</strong> when a print is already running and it is later than you planned. They cap
                speed and soften the bed, but not XY acceleration.
              </li>
            </ul>
          </section>
          <section>
            <h2>Switch by hand</h2>
            <p>
              The same file adds these commands to the printer's console, for a print that is already running. While quiet mode is on it holds a ceiling over the limits the
              print asks for, so it also keeps acceleration down. It only ever lowers a limit, and it only acts in the body of a print, from the first layer on.
            </p>
            <dl className="definition-list">
              {MACROS.map((macro) => (
                <div key={macro.command}>
                  <dt>
                    <code>{macro.command}</code>
                  </dt>
                  <dd>{macro.does}</dd>
                </div>
              ))}
            </dl>
            <p>
              Your phone or your smart home can send them too:{' '}
              <a href={SMART_HOME_URL} rel="noreferrer">
                a home screen button, and Home Assistant
              </a>
              .
            </p>
            <h3>How live levels differ from a quiet file</h3>
            <ul>
              <li>
                The firmware has one top speed for print moves and travel moves alike, so a live level uses its travel speed
                for both. A quiet file can slow them separately.
              </li>
              <li>
                The top speed never goes below 170 mm/s, to leave the firmware's nozzle wipe alone. Live Silent therefore
                tops out at 170 mm/s, not 120.
              </li>
              <li>
                The auxiliary fan is only held down if you also install the second file, <code>hush_aux_fan.cfg</code>.
              </li>
              <li>
                The top cover's fan is lowered to 30 % at Night and switched off at Silent, while the chamber is cooler than
                the slicer asked for. The printer turns it back up by itself when the chamber gets warm.
              </li>
              <li>
                Quiet mode you switch on by hand ends when the print ends. It is also lost, with any timer, if the firmware restarts. Night hours in the file are not.
              </li>
            </ul>
            <p>
              <a href={MACRO_NOTES_URL} rel="noreferrer">
                Read the macro notes: every command, what was checked, and a ten-minute test for owners
              </a>
              .
            </p>
          </section>

          {LOCAL_MODE ? null : (
            <section>
              <h2>Watch and switch it from this page</h2>
              <HostedLocalModeNote />
            </section>
          )}

          <section>
            <h2>Three lines that need nothing installed</h2>
            <p>
              Type these in the printer's console while it prints. They are commands in Snapmaker's stock firmware, so there
              is nothing to add.
            </p>
            <CodeBlock lines={CONSOLE_LINES} label="Console commands for a quieter print" />
            <dl className="definition-list">
              <div>
                <dt>
                  <code>SET_VELOCITY_LIMIT VELOCITY=200</code>
                </dt>
                <dd>
                  Caps the toolhead at 200 mm/s. Every move is limited, travel and the dock moves of a tool change included.
                  Do not go below 170: the firmware's own nozzle wipe runs at 167 mm/s, and this limit would slow it.
                </dd>
              </div>
              <div>
                <dt>
                  <code>SET_MAX_Z_ACCEL A=200</code>
                </dt>
                <dd>
                  Softens the bed's reversal on each Z-hop. 200 is the value Snapmaker's wiki recommends against the thump.
                  Stock is 500.
                </dd>
              </div>
              <div>
                <dt>
                  <code>SET_MAX_Z_VELOCITY V=15</code>
                </dt>
                <dd>Halves the bed's top speed. Stock is 30 mm/s.</dd>
              </div>
            </dl>
            <p>
              The limits stay until you set them again or the firmware restarts, so they also apply to the next print. To go
              back to stock:
            </p>
            <CodeBlock lines={RESTORE_LINES} label="Console commands that restore the stock limits" />
            <p>
              These lines do not lower XY acceleration. The sliced file sets acceleration again before nearly every feature,
              so a value typed in the console is gone within seconds. Holding it down takes the{' '}
              <a href={`#${PATHS.quiet}`}>quiet file</a> or the macros above.
            </p>
          </section>

        </div>
      </article>
    </>
  );
}
