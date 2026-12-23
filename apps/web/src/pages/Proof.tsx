import type { ReactNode } from 'react';
import { REPO_URL } from '../components/Chrome';
import { CodeBlock } from '../components/CodeBlock';
import { ArrowRightIcon } from '../components/icons';
import { PageTop } from '../components/PageTop';
import { EVIDENCE } from '../lib/evidence';
import { formatDurationWords, formatNumber } from '../lib/format';
import { PATHS } from '../lib/route';
import { LiveCheck } from '../proof/LiveCheck';
import '../styles/proof.css';

const { samples, wider, spoiled, dockSeconds, fuzzed, firmware } = EVIDENCE;
const file = (path: string): string => `${REPO_URL}/blob/main/${path}`;
const MATRIX = 'bash verify/matrix.sh';

interface Claim {
  figure: ReactNode;
  claim: string;
  ran: ReactNode;
  command: string;
  not: string;
}

const CLAIMS: readonly Claim[] = [
  {
    figure: (
      <>
        {samples.accepted} <span>of {samples.runs}</span>
      </>
    ),
    claim: 'The firmware accepts what Hush writes',
    ran: `${samples.files} sample files at three levels, each quiet from start to end, quiet for some hours, as an A/B test, and with every option at once. No error and no command it does not know. A wider set of ${wider.files} files, too large to publish or not ours to, gave ${wider.accepted} of ${wider.runs}.`,
    command: MATRIX,
    not: 'That the print succeeds. A PC has no heaters, no sensors and no bed, so homing, heating and purging are not run.',
  },
  {
    figure: (
      <>
        {formatNumber(samples.capViolations)} <span>of {formatNumber(samples.movesChecked)}</span>
      </>
    ),
    claim: 'No move in a quiet layer is over its limit',
    ran: `Every move the firmware planned in those layers, held against the level. As sliced, ${formatNumber(samples.aboveCapsInInput)} of the same moves are over it.`,
    command: MATRIX,
    not: "That it is quiet. A limit is a speed or an acceleration, not a sound. And a file cannot limit the acceleration at the dock, or a toolhead's first purge.",
  },
  {
    figure: (
      <>
        {Math.abs(samples.worstTotalError.seconds).toFixed(2)} <span>s off</span>
      </>
    ),
    claim: 'The time you are told is the time the firmware plans',
    ran: `The largest error on any whole print. That one takes ${formatDurationWords(samples.worstTotalError.firmwareTotal)}.`,
    command: MATRIX,
    not: 'How long heating takes. That part is an estimate, and the result page says so.',
  },
  {
    figure: (
      <>
        {formatNumber(samples.normalLayersCompared - samples.normalLayersDifferent)} <span>of {formatNumber(samples.normalLayersCompared)}</span>
      </>
    ),
    claim: 'Outside your quiet hours, nothing changes',
    ran: 'Every layer Hush left as sliced takes the firmware as long as before, to a tenth of a thousandth of a second.',
    command: MATRIX,
    not: 'That a real print keeps to the clock. Hush allows ten minutes on both sides of your quiet hours for that.',
  },
  {
    figure: (
      <>
        {samples.unhushIdentical} <span>of {samples.runs}</span>
      </>
    ),
    claim: 'Undo gives back your file, byte for byte',
    ran: 'Each quiet file turned back and compared with the one it was made from.',
    command: 'hush undo my-print_hush.gcode',
    not: 'Anything about a quiet file you have edited by hand.',
  },
  {
    figure: (
      <>
        {dockSeconds.stock.toFixed(2)} <span>to</span> {dockSeconds.night.toFixed(2)} <span>s</span>
      </>
    ),
    claim: 'Tool changes slow down too',
    ran: "How long the firmware's own moves at the dock take, as sliced and at Night. Hush does not write those moves; it lowers the limit they obey.",
    command: 'verify/experiments.sh --check',
    not: 'That the clunk is gone. The dock starts and stops as hard as before, unless you add the optional file that softens it.',
  },
  {
    figure: (
      <>
        {formatNumber(fuzzed)} <span>made up</span>
      </>
    ),
    claim: 'Files no slicer would write come out right',
    ran: 'Random moves, limits, fans, tool changes and settings. Every file within every rule, and every one restored byte for byte. The first runs found two faults, both fixed.',
    command: `cd packages/core && HUSH_FUZZ=${fuzzed} npx vitest run test/fuzz.test.ts`,
    not: 'That there is no file that breaks it. If you find one, that is a bug report worth having.',
  },
  {
    figure: (
      <>
        {spoiled.caught} <span>of {spoiled.files}</span>
      </>
    ),
    claim: 'The checks can fail',
    ran: 'One quiet file, broken in a different way for each check: a speed put back, a coordinate moved by a thousandth of a millimetre, a command that does not exist. Every check caught its own.',
    command: `${MATRIX} --prove-checks`,
    not: `That there is no fault of ${spoiled.files === 10 ? 'an eleventh' : 'another'} kind.`,
  },
];

const OPEN: ReadonlyArray<{ title: string; text: ReactNode }> = [
  {
    title: 'How much quieter it is',
    text: (
      <>
        Nobody has measured a U1 running Hush, so there is no decibel figure anywhere on this site. <a href={`#${PATHS.test}`}>The test print</a> and a phone would settle it.
      </>
    ),
  },
  { title: 'A print on a real U1', text: 'Everything above is the firmware’s code on a PC. No U1 has printed a quiet file yet, as far as we know.' },
  { title: 'The meter on a real phone', text: 'It reads a known 5 dB difference right in Chrome with a simulated microphone. Real phones and real rooms are untested.' },
  { title: 'Sending to a real printer', text: 'Uploads and night hours were tested on Snapmaker’s Klipper and Moonraker running in Docker, not on a printer’s own network.' },
];

export function ProofPage() {
  return (
    <div className="grand">
      <PageTop title="Check it yourself" lede="Every claim Hush makes, with its number, the command that repeats it, and what it does not prove. The first check has already started, in your browser." />

      <section className="band" aria-labelledby="live-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="live-title">Every dot is a move</h2>
            <p>Your browser has just planned a whole print the way the printer would, and held every move against the limits. Then it made the quiet file, and did it again.</p>
          </div>
          <LiveCheck />
        </div>
      </section>

      <section className="band band--tint" aria-labelledby="claims-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="claims-title">Now ask the firmware</h2>
            <p>
              These ran on Snapmaker's own firmware code: release 2.2.0, commit <code>{firmware}</code>, on a PC. The same files gave the same result on releases 2.1.0, 2.0.0 and 1.6.0. The figures are read from the project's result files when this site is built, so they cannot
              drift from them.
            </p>
          </div>
          <ol className="claims">
            {CLAIMS.map((claim) => (
              <li key={claim.claim}>
                <p className="claims__figure">{claim.figure}</p>
                <div className="claims__what">
                  <h3>{claim.claim}</h3>
                  <p>{claim.ran}</p>
                </div>
                <div className="claims__more">
                  <p>
                    <strong>Does not prove</strong> {claim.not.charAt(0).toLowerCase() + claim.not.slice(1)}
                  </p>
                  <code>{claim.command}</code>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="band" aria-labelledby="open-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="open-title">What nobody has checked yet</h2>
          </div>
          <dl className="open-ends">
            {OPEN.map((item) => (
              <div key={item.title}>
                <dt>{item.title}</dt>
                <dd>{item.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="band band--tint" aria-labelledby="run-title">
        <div className="wrap run-it">
          <div className="section-head">
            <h2 id="run-title">Run all of it</h2>
            <p>
              You need Docker, bash, Python 3, Node with pnpm, and bun. The first run builds the firmware, which takes several minutes. After that, the six samples take about ten minutes on four processor
              cores.
            </p>
          </div>
          <div className="run-it__how">
            <CodeBlock label="Commands that repeat the checks" lines={[`git clone ${REPO_URL}`, 'cd u1-hush', 'pnpm install', MATRIX, `${MATRIX} --prove-checks`, 'verify/experiments.sh --check']} />
            <CodeBlock label="Command that shows your own file to the firmware" lines={['verify/verify.sh my-print.gcode']} />
            <p className="run-it__links">
              <a className="more" href={`${REPO_URL}/actions/workflows/verify.yml`} rel="noreferrer">
                See it run on GitHub <ArrowRightIcon size={16} />
              </a>
              <a className="more" href={file('verify/EVIDENCE.md')} rel="noreferrer">
                Read every table <ArrowRightIcon size={16} />
              </a>
              <a className="more" href={file('verify/README.md')} rel="noreferrer">
                How the check works, and what it leaves out <ArrowRightIcon size={16} />
              </a>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
