import type { ReactNode } from 'react';
import { REPO_URL } from '../components/Chrome';
import { CodeBlock } from '../components/CodeBlock';
import { ArrowRightIcon } from '../components/icons';
import { PageTop } from '../components/PageTop';
import { formatNumber, formatPercent } from '../lib/format';
import { PATHS } from '../lib/route';
import { Spread } from './compare/Spread';
import ways from './compare/ways.json';
import '../styles/proof.css';
import '../styles/compare.css';

const { one, four } = ways;
type Planned = typeof one.stock;

interface Row {
  way: string;
  what: ReactNode;
  /** The one-colour sample and the four-colour one. */
  planned: readonly [Planned, Planned];
  fans: string;
  hours: string;
}

const ROWS: readonly Row[] = [
  { way: 'As sliced', what: 'A stock profile of Snapmaker Orca', planned: [one.stock, four.stock], fans: 'As sliced', hours: 'No' },
  { way: 'Speed setting at 50 %', what: 'The slider in Fluidd, or M220 in the console', planned: [one.slider[50], four.slider[50]], fans: 'As sliced', hours: 'By hand' },
  { way: 'Slower speeds in the slicer', what: "Night's speeds, with the accelerations left alone", planned: [one.speeds, four.speeds], fans: 'As sliced', hours: 'No' },
  { way: 'Hush preset, Night', what: 'Imported into Snapmaker Orca', planned: [one.preset.night, four.preset.night], fans: 'As sliced', hours: 'No' },
  { way: 'Hush on the printer, Night', what: 'Night hours in its own settings', planned: [one.printer.night, four.printer.night], fans: 'Cover fan', hours: "By the printer's clock" },
  { way: 'Hush on the file, Night', what: 'This site, or the command line', planned: [one.file.night, four.file.night], fans: 'Cover and auxiliary fan', hours: 'By the planned time' },
];

const share = (planned: Planned, stock: Planned): string => formatPercent((planned.time / stock.time - 1) * 100);
const longer = (planned: Planned, stock: Planned): string => (planned === stock ? '0' : `+${share(planned, stock)}`);

const BETTER: ReadonlyArray<{ title: string; text: ReactNode }> = [
  {
    title: 'A print is running and it is too loud now',
    text: (
      <>
        Set the speed to 50 % in Fluidd. It works on any print at once, with nothing to prepare. Three things to know: the accelerations stay, filament is pulled back more slowly too, and in a print with a prime
        tower the slicer sets the speed back to 100 % for every tool change.
      </>
    ),
  },
  {
    title: 'It is the whine that bothers you, not the knocks',
    text: (
      <>
        Lower the speeds in the slicer and leave the accelerations. The motors then turn no faster than at Night, for {share(one.speeds, one.stock)} more time on the one-colour print instead of{' '}
        {share(one.file.night, one.stock)}. Nearly every jolt stays. The meter's <a href={`#${PATHS.meter}?do=speeds`}>speed check</a> says which speeds are loud on your printer.
      </>
    ),
  },
  {
    title: 'Every print should be quiet from start to end',
    text: (
      <>
        <a href={`${REPO_URL}/blob/main/presets/README.md`} rel="noreferrer">
          The presets
        </a>{' '}
        are less work. There is no file to process, and the slicer's preview shows you what will be printed. The bed and the dock stay as they are.
      </>
    ),
  },
  {
    title: 'You have not calibrated the motors yet',
    text: (
      <>
        Snapmaker's Motor Vibration Compensation, new in firmware 2.2.0, corrects the steps of the X and Y motors and costs no print time. It is off until you run it: Settings, Device Calibration. Do that first,
        whatever else you choose. We have not measured what it does to the sound.
      </>
    ),
  },
  {
    title: 'Fans, or the dock, are the loudest part',
    text: (
      <>
        No print file reaches the hotend and mainboard fans, or how hard a toolhead lands in its dock. A mat under the printer or a cabinet around it works on all of it, day and night, and the print takes no
        longer. A closed cabinet also keeps the heat in, and the top cover's fan turns up as the chamber warms. We have measured neither, but you can: run the
        meter's <a href={`#${PATHS.meter}?do=speeds`}>speed check</a> before and after, and it says what the mat did on your table.
      </>
    ),
  },
  {
    title: 'Nobody sleeps near the printer',
    text: 'Leave it as sliced. Hush makes every quiet layer slower, and there is no reason to pay for that.',
  },
];

export function ComparePage() {
  return (
    <>
      <PageTop
        title="Other ways to print quietly"
        lede="There are several, some of them cost less time than Hush, and one is a slider you already have. This is what each one changes on the same two prints."
      />
      <div className="compare">
        <section className="band">
          <div className="wrap">
            <Spread />
          </div>
        </section>

        <section className="band band--tint" aria-labelledby="ways-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="ways-title">What each way changes</h2>
              <p>The highest value the firmware plans for a move of the print. Lower is gentler.</p>
            </div>
            <div className="table-scroll">
              <table className="data-table stack-table ways-table">
                <caption className="sr-only">What each way of printing quietly changes, on the same two prints</caption>
                <thead>
                  <tr>
                    <th scope="col">Way</th>
                    <th scope="col" className="num">
                      Head speed <span className="unit">mm/s</span>
                    </th>
                    <th scope="col" className="num">
                      Start or stop <span className="unit">mm/s²</span>
                    </th>
                    <th scope="col" className="num">
                      Bed on a hop <span className="unit">mm/s²</span>
                    </th>
                    <th scope="col" className="num">
                      Tool change <span className="unit">mm/s</span>
                    </th>
                    <th scope="col">Fans</th>
                    <th scope="col">Only at night</th>
                    <th scope="col" className="num">
                      Longer by <span className="unit">one colour</span>
                    </th>
                    <th scope="col" className="num">
                      Longer by <span className="unit">four colours</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(({ way, what, planned, fans, hours }) => (
                    <tr key={way}>
                      <th scope="row">
                        {way}
                        <span className="caps-table__hint">{what}</span>
                      </th>
                      <td className="num" data-label="Head speed, mm/s">
                        {formatNumber(planned[0].speed)}
                      </td>
                      <td className="num" data-label="Start or stop, mm/s²">
                        {formatNumber(planned[1].accel)}
                      </td>
                      <td className="num" data-label="Bed on a hop, mm/s²">
                        {formatNumber(planned[1].bed)}
                      </td>
                      <td className="num" data-label="Tool change, mm/s">
                        {formatNumber(planned[1].dock)}
                      </td>
                      <td data-label="Fans">{fans}</td>
                      <td data-label="Only at night">{hours}</td>
                      <td className="num" data-label="Longer by, one colour">
                        {longer(planned[0], one.stock)}
                      </td>
                      <td className="num" data-label="Longer by, four colours">
                        {longer(planned[1], four.stock)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ways-table__note">
              With the speed setting at 50 %, the four-colour print still reaches {formatNumber(four.slider[50].speed)} mm/s around its prime tower. At the dock, every way starts and stops at the 5,000 mm/s² of the
              printer's own configuration.
            </p>
          </div>
        </section>

        <section className="band" aria-labelledby="better-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="better-title">When something else is the better choice</h2>
            </div>
            <dl className="open-ends">
              {BETTER.map((item) => (
                <div key={item.title}>
                  <dt>{item.title}</dt>
                  <dd>{item.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="band band--tint" aria-labelledby="compare-not-title">
          <div className="wrap run-it">
            <div className="section-head">
              <h2 id="compare-not-title">What this does not say</h2>
              <p>
                Which one sounds quietest. These are planned moves, not a recording, and nobody has measured a U1 with any of them. If you have one, <a href={`#${PATHS.meter}`}>your phone can</a>.
              </p>
            </div>
            <div className="run-it__how">
              <p>
                Two prints, sliced with Snapmaker Orca 2.4.3 and planned the way the firmware does. For the speed setting, the plan was held against Snapmaker's own firmware code: the same time to within 0.06
                seconds. Hush on the printer is worked out from the same limits, put into the file.
              </p>
              <CodeBlock label="Commands that repeat the comparison" lines={['docker build -t u1-hush-slice tools/slice', 'bun tools/slice/compare-ways.ts']} />
              <p className="run-it__links">
                <a className="more" href={`${REPO_URL}/blob/main/docs/SLICE-QUIETER.md`} rel="noreferrer">
                  Three slicer settings that go well with Hush <ArrowRightIcon size={16} />
                </a>
                <a className="more" href={`#${PATHS.twoFiles}`}>
                  Compare two files of your own <ArrowRightIcon size={16} />
                </a>
              </p>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
