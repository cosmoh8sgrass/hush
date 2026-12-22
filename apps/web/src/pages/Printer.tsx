import { useEffect, type ReactNode } from 'react';
import { REPO_URL } from '../components/Chrome';
import { Contents } from '../components/Contents';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { CopyIcon } from '../components/icons';
import { useCopy } from '../lib/hooks';
import { PATHS } from '../lib/route';
import { LOCAL_MODE } from '../printer/local';
import { MacroControls } from '../printer/MacroControls';
import { UntestedTag } from '../printer/PrinterAddress';
import { usePrinter } from '../printer/usePrinter';

const MACRO_NOTES_URL = `${REPO_URL}/blob/main/firmware/README.md`;
const CLI_URL = `${REPO_URL}/tree/main/packages/cli`;

const CONSOLE_LINES = ['SET_VELOCITY_LIMIT VELOCITY=200', 'SET_MAX_Z_ACCEL A=200', 'SET_MAX_Z_VELOCITY V=15'];
const RESTORE_LINES = ['SET_VELOCITY_LIMIT VELOCITY=500', 'SET_MAX_Z_ACCEL A=500', 'SET_MAX_Z_VELOCITY V=30'];

/** Wording follows the macro descriptions in firmware/hush.cfg. */
const MACROS: Array<{ command: string; does: ReactNode }> = [
  {
    command: 'HUSH',
    does: (
      <>
        Quiet mode on, for the running print or for the next one if nothing is printing. It uses Night unless you add{' '}
        <code>LEVEL=evening</code> or <code>LEVEL=silent</code>.
      </>
    ),
  },
  {
    command: 'HUSH_OFF',
    does: 'Quiet mode off. Limits go back to what the print last asked for.',
  },
  {
    command: 'HUSH_IN MINUTES=90 FOR=480',
    does: (
      <>
        Quiet mode on in 90 minutes, and off 480 minutes after that. Without <code>FOR</code> it stays on until the print
        ends or you type <code>HUSH_OFF</code>. Times are minutes from now, because a macro has no clock.
      </>
    ),
  },
  {
    command: 'HUSH_STATUS',
    does: 'Says what quiet mode is doing, and why it is waiting if it is.',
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

/** The hosted page may not connect to a printer, so it says how to get the copy that can. */
function HostedLocalModeNote() {
  return (
    <>
      <p>
        When Hush runs on your own computer, this page can type the macro commands for you: buttons for Evening, Night,
        Silent, quiet mode off, and status. The result page can also put a quiet file on the printer for you.
      </p>
      <p>
        This copy of the page cannot do that, on purpose. It may only connect to the site it came from, which is how it
        keeps your print files in your browser. The printer would refuse it as well: it only answers web pages from a
        short list of addresses, and this site is not on that list.
      </p>
      <p>
        To get the controls, run <code>hush ui</code> from the Hush command-line tool on a computer on the same network as
        the printer. It opens this same page at <code>http://localhost:4874</code>, with the printer controls switched on.{' '}
        <a href={CLI_URL} rel="noreferrer">
          The command-line tool is in the repo
        </a>
        .
      </p>
      <p className="muted">
        The controls have not been tried on a printer yet. They use the printer's own web interface, the same one Fluidd
        uses, and they never start a print.
      </p>
    </>
  );
}

/** Local mode: the printer's address, a connection test, and the macro buttons. */
function LocalControls() {
  const printer = usePrinter();
  const { address, connection, check } = printer;
  // A stored address is tested once on arrival, so the buttons are ready without a click.
  useEffect(() => {
    if (address.trim() !== '' && connection.status === 'idle') void check();
    // Only on arrival: later address edits wait for the owner to press the button.
  }, []);
  return (
    <>
      <p>
        This page runs on your own computer, so it can talk to the printer. The buttons type the macro pack's commands for
        you and show the printer's answer. They need the macro pack on the printer.
      </p>
      <MacroControls />
      <p className="muted small">
        These controls have not been tried on a printer yet. They use the printer's own web interface, the same one
        Fluidd uses, and they never start a print.
      </p>
    </>
  );
}

function CodeBlock({ lines, label }: { lines: string[]; label: string }) {
  const [state, copy] = useCopy();
  return (
    <div className="code-block">
      <pre aria-label={label}>
        <code>{lines.join('\n')}</code>
      </pre>
      <button type="button" className="button button--quiet button--small" onClick={() => copy(lines.join('\n'))}>
        <CopyIcon size={16} /> {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy blocked' : 'Copy'}
      </button>
    </div>
  );
}

export function PrinterPage() {
  return (
    <>
      <PageTop
        title="On the printer"
        lede="A quiet file needs nothing on the printer. This page is for switching by hand, during a print that is already running."
      />
      <article className="page prose">
        <Contents />
        <div className="prose__text">

          <section>
            <h2>Three lines that work with nothing installed</h2>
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
              <a href={`#${PATHS.quiet}`}>quiet file</a> or the macro pack below.
            </p>
          </section>

          <section>
            <h2>The macro pack</h2>
            <Notice tone="warning" title="Not yet run on a real printer.">
              The macro pack has been checked against Snapmaker's firmware code in simulation only. Read the notes in the
              repo before you load it.
            </Notice>
            <p>
              The optional macro pack is <code>firmware/hush.cfg</code> in the repo. While quiet mode is on it holds a ceiling
              over the limits the print asks for, so it can keep acceleration down during a running print. It only ever
              lowers a limit, and it only acts in the body of a print, from the first layer on.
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
              <li>Quiet mode ends when the print ends. It is also lost, with any timer, if the firmware restarts.</li>
            </ul>
            <p>
              Installing it means adding the file to the printer's configuration.{' '}
              <a href={MACRO_NOTES_URL} rel="noreferrer">
                Read the macro pack notes: install steps, what was checked, and a ten-minute test for owners
              </a>
              .
            </p>
          </section>

          <section aria-labelledby="local-title">
            <h2 id="local-title">
              Send commands from this page <UntestedTag />
            </h2>
            {LOCAL_MODE ? <LocalControls /> : <HostedLocalModeNote />}
          </section>

          <section>
            <h2>Which one to use</h2>
            <ul>
              <li>
                <strong>A quiet file</strong> when you know your quiet hours before you start. It tells you the finish time
                first, and nothing is installed on the printer.
              </li>
              <li>
                <strong>The console lines</strong> when a print is already running and it is later than you planned. They cap
                speed and soften the bed, but not XY acceleration.
              </li>
              <li>
                <strong>The macro pack</strong> if you switch during prints often and want one command for it, acceleration
                included.
              </li>
            </ul>
          </section>
        </div>
      </article>
    </>
  );
}
