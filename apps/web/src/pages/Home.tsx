import { ArrowRightIcon } from '../components/icons';
import { SampleReplay } from '../player/SampleReplay';
import { PATHS } from '../lib/route';
import { SAMPLE_PRINTS } from './tool/samples';

const STEPS = [
  {
    title: 'Slice as usual',
    text: 'Use Snapmaker Orca and your normal profile. Export the plate as G-code.',
  },
  {
    title: 'Drop the file here',
    text: 'Pick a level and your quiet hours. Hush shows when the print will switch and when it will finish.',
  },
  {
    title: 'Print the quiet file',
    text: "Download it, upload it to the printer in Fluidd, and start it on the printer's touchscreen.",
  },
];

const FACTS = [
  {
    title: 'Stock firmware',
    text: 'Hush only rewrites the sliced file, using commands the U1 already understands. There is nothing to install on the printer.',
  },
  {
    title: 'Your file stays here',
    text: 'The file is read and rewritten in your browser and is never uploaded. The site tells your browser to block every connection to anywhere else.',
  },
  {
    title: 'The time cost comes first',
    text: 'You see the new finish time, every mode switch and what was changed before you decide to print.',
  },
];

export function HomePage() {
  return (
    <div className="page home">
      <section className="hero">
        <div className="hero__text">
          <p className="eyebrow">Night mode for the Snapmaker U1</p>
          <h1>Quiet prints for the hours you choose.</h1>
          <p className="lede">
            The U1 is loud at night. Hush rewrites your sliced file so the printer moves more gently, for the whole print or
            only during your quiet hours. It shows what that costs in time before you print.
          </p>
          <div className="hero__actions">
            <a className="button button--primary button--large" href={`#${PATHS.quiet}`}>
              Try it <ArrowRightIcon size={18} />
            </a>
            <a className="button button--large" href={`#${PATHS.test}`}>
              Have a U1? Measure it
            </a>
          </div>
          <p className="hero__note">No sliced file to hand? The tool has two sample prints to try.</p>
        </div>
        <SampleReplay />
      </section>

      <section aria-labelledby="facts-title">
        <h2 id="facts-title" className="sr-only">
          What to know
        </h2>
        <ul className="fact-grid">
          {FACTS.map((fact) => (
            <li key={fact.title} className="fact">
              <h3>{fact.title}</h3>
              <p>{fact.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="steps-title" className="home__section">
        <h2 id="steps-title">Three steps</h2>
        <ol className="step-grid">
          {STEPS.map((step, i) => (
            <li key={step.title} className="step-card">
              <span className="step__number" aria-hidden="true">
                {i + 1}
              </span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
        <p>
          <a className="button button--primary" href={`#${PATHS.quiet}`}>
            Quiet a file <ArrowRightIcon size={18} />
          </a>
        </p>
      </section>

      <section aria-labelledby="hours-title" className="home__section home__section--split">
        <div>
          <h2 id="hours-title">Only the hours you need</h2>
          <p>
            Tell Hush when the print starts and when it has to be quiet. Layers inside those hours print gently, the rest print exactly as
            sliced. Add a time it must finish by, and Hush picks the quietest level that still makes it, or says that none does.
          </p>
        </div>
        <NightStrip />
      </section>

      <section aria-labelledby="measure-title" className="home__section measure-call">
        <div>
          <h2 id="measure-title">Nobody has measured it yet. You could be first.</h2>
          <p>
            Hush was checked move by move in Snapmaker's own firmware code, but code makes no sound. If you have a U1, print a ready-made
            test: it switches between normal and Night on its own, and your phone hears the difference. One tap, {SAMPLE_PRINTS[1]?.grams} g of
            PLA, about half an hour.
          </p>
        </div>
        <a className="button button--primary button--large" href={`#${PATHS.test}`}>
          Get the test print <ArrowRightIcon size={18} />
        </a>
      </section>

      <section aria-labelledby="honest-title" className="home__section home__section--split">
        <div>
          <h2 id="honest-title">What Hush changes</h2>
          <p>
            Four things make the U1 loud: fast moves, the bed reversing on every Z-hop, the toolhead docking at a tool
            change, and the fans. Hush lowers the speed and acceleration of moves, softens the Z-hop, slows the dock
            moves and can cap the cavity fan. It never changes the shape of the part, the extrusion or the temperatures.
          </p>
          <p>
            <a href={`#${PATHS.how}`}>See each rule and the firmware command behind it</a>.
          </p>
        </div>
        <div>
          <h2>What Hush does not claim</h2>
          <p>
            There is no decibel figure on this site, because the sound has not been measured yet. Hush reports what
            changes in the motion: speeds, accelerations and tool changes. How that sounds in your room is for owners
            to measure. The <a href={`#${PATHS.meter}`}>noise meter</a> on this site does that with a phone.
          </p>
        </div>
      </section>
    </div>
  );
}

/**
 * A drawing of the idea, not data: a print bar that turns quiet where it crosses the
 * quiet hours. It carries no numbers except the default window, so it cannot be read as
 * a result. It is drawn 360 units wide so its text stays readable on a phone.
 */
function NightStrip() {
  return (
    <figure className="night-strip">
      <svg viewBox="0 0 360 176" role="img" aria-label="Drawing: a print that starts in the evening, runs quietly from 22:00 to 07:00, and returns to normal speed in the morning.">
        <rect className="quiet-column" x="110" y="32" width="170" height="118" />
        <rect className="quiet-band" x="110" y="10" width="170" height="22" rx="4" />
        <text className="quiet-band__label" x="118" y="25">
          Quiet hours
        </text>
        <path className="night-strip__moon" d="M265 13.5a7.6 7.6 0 1 0 4.3 11.7 6.4 6.4 0 0 1-4.3-11.7Z" />

        <text className="lane-title" x="14" y="58">
          As sliced
        </text>
        <rect className="level-fill--normal" x="14" y="65" width="290" height="22" rx="4" />

        <text className="lane-title" x="14" y="110">
          With Hush
        </text>
        <rect className="level-fill--normal" x="14" y="117" width="95" height="22" rx="4" />
        <rect className="level-fill--night" x="111" y="117" width="168" height="22" rx="4" />
        <rect className="level-fill--normal" x="281" y="117" width="57" height="22" rx="4" />
        <text className="segment-label segment-label--night" x="119" y="132">
          Night mode
        </text>

        <line className="axis-line" x1="14" x2="346" y1="150" y2="150" />
        <line className="grid-line" x1="110" x2="110" y1="32" y2="150" />
        <line className="grid-line" x1="280" x2="280" y1="32" y2="150" />
        <text className="tick-label" x="110" y="167" textAnchor="middle">
          22:00
        </text>
        <text className="tick-label" x="280" y="167" textAnchor="middle">
          07:00
        </text>
      </svg>
      <figcaption>
        A drawing, not a measurement. Layers that fall in your quiet hours are slowed. The rest print exactly as sliced,
        and the print ends a little later.
      </figcaption>
    </figure>
  );
}
