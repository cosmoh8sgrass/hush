import { useEffect, useState } from 'react';
import { REPO_URL } from '../components/Chrome';
import { DownloadIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { QrCode } from '../components/QrCode';
import { isCancelled, plateGcode, runHush, type PlateOutcome } from '../engine';
import { formatDuration, runtimeUtcOffset } from '../lib/format';
import { MAPPING_TOPIC_URL } from '../components/PrintSteps';
import { meterLink, PATHS } from '../lib/route';
import { fetchSample, SAMPLE_PRINTS, type SamplePrint } from './tool/samples';

const RESULT_FORM_URL = `${REPO_URL}/issues/new?template=noise-result.yml`;

interface TestPrint {
  sample: SamplePrint;
  title: string;
  /** Where the filament goes. */
  loaded: string;
}

const TESTS: readonly TestPrint[] = [
  { sample: SAMPLE_PRINTS[1]!, title: 'One colour', loaded: 'in toolhead 1' },
  { sample: SAMPLE_PRINTS[0]!, title: 'Four colours, with tool changes', loaded: 'spread over all four toolheads' },
];

interface Ready {
  url: string;
  fileName: string;
  outcome: PlateOutcome;
}

/** Makes the A/B file in this browser from a bundled print, exactly as "Quiet a file" would. */
async function prepare(test: TestPrint, signal: AbortSignal): Promise<Ready> {
  const file = await fetchSample(test.sample, signal);
  const startAt = Date.now();
  const run = await runHush(
    file,
    { plates: 'all', options: { level: 'night', abTest: true, startAt, utcOffsetMinutes: runtimeUtcOffset(startAt) } },
    { signal },
  );
  const outcome = run.plates[0]!;
  // The printer lists only plain G-code, not a .gcode.3mf.
  const gcode = await plateGcode(run.output, run.fileName, outcome.name, signal);
  return { url: URL.createObjectURL(gcode), fileName: `hush-test-${test.sample.toolChanges > 0 ? 'four-colour' : 'one-colour'}.gcode`, outcome };
}

export function TestPage() {
  const [choice, setChoice] = useState(0);
  const [state, setState] = useState<Ready | { failed: string } | null>(null);
  const test = TESTS[choice]!;

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    setState(null);
    prepare(test, controller.signal).then(
      (ready) => {
        url = ready.url;
        if (controller.signal.aborted) URL.revokeObjectURL(url);
        else setState(ready);
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isCancelled(error)) setState({ failed: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [test]);

  const ready = state && 'url' in state ? state : null;
  const link = ready ? meterLink(location.href, ready.outcome.meterPlan, false) : null;
  const seconds = ready?.outcome.report.after.time ?? null;
  const blocks = ready?.outcome.report.abBlocks?.length ?? null;

  return (
    <>
      <PageTop
        title="Have a U1? Measure it."
        lede="Nobody has measured how much quieter Hush makes a real U1. This print switches between normal and Night on its own, and your phone hears the difference. You need a phone, a little PLA and a quiet room."
      />
      <section className="page test-page">

        <fieldset className="choice-cards">
          <legend>Pick a test print</legend>
          {TESTS.map((t, i) => (
            <label key={t.title} className="choice-card">
              <input className="sr-only" type="radio" name="test-print" checked={choice === i} onChange={() => setChoice(i)} />
              <span className="choice-card__body">
                <strong>{t.title}</strong>
                <span>
                  {t.sample.grams} g of PLA {t.loaded}
                </span>
                {choice === i && seconds !== null ? <span>About {formatDuration(seconds)}, heating included</span> : null}
              </span>
            </label>
          ))}
        </fieldset>

        {state && 'failed' in state ? <Notice tone="error" title="The test print could not be made.">{state.failed}</Notice> : null}

        <ol className="test-steps">
          <li>
            <h2>Get the file onto the printer</h2>
            <p>
              <a className="button button--primary button--large" href={ready?.url} download={ready?.fileName} aria-disabled={ready === null}>
                <DownloadIcon size={18} /> {ready ? 'Download the test print' : 'Making the file'}
              </a>
            </p>
            <p>
              Sliced with Snapmaker Orca's stock U1 profile: 0.4 mm nozzle, PLA, textured PEI plate. Open the printer's address in a browser (Fluidd) and
              upload the file there. Do not press start yet.
            </p>
          </li>
          <li>
            <h2>Open the meter on your phone</h2>
            <div className="test-steps__meter">
              <div>
                <p>
                  Scan the code. It carries this print's schedule{blocks === null ? '' : `, ${blocks} blocks,`} so the meter knows when the print is quiet. Put
                  the phone about 1 m from the printer, not on the same table, and follow the steps on its screen.
                </p>
                {link ? (
                  <p>
                    <a href={link}>Or open the meter here</a>, if you are reading this on the phone.
                  </p>
                ) : null}
              </div>
              {link ? <QrCode text={link} label="QR code that opens the noise meter for this test print" /> : null}
            </div>
          </li>
          <li>
            <h2>Start the print on the touchscreen</h2>
            <p>
              The printer heats up and draws one straight line along the front of the plate. When it moves on and starts the first layer, tap once
              on the phone. Then leave the room alone until the print is done.
              {test.sample.toolChanges > 0 ? (
                <>
                  {' '}
                  Start it on the touchscreen, not in Fluidd, so the printer <a href={MAPPING_TOPIC_URL} rel="noreferrer">matches your filaments</a>.
                </>
              ) : null}
            </p>
          </li>
          <li>
            <h2>Post what it says</h2>
            <p>
              The meter shows quiet minus normal in dB with its margin, or says there is no clear difference. Both help. Tap <strong>Copy result</strong> and
              paste it into a{' '}
              <a href={RESULT_FORM_URL} rel="noreferrer">
                result form on GitHub
              </a>
              . No sound leaves the phone.
            </p>
          </li>
        </ol>

        <Notice tone="info" title="Before you print">
          This file was accepted by Snapmaker's own firmware code on a PC, but nobody has printed it on a real U1 yet. Stay near the printer for the first layers, as with any
          new file. If you stop it part-way, restart the printer before the next print: it keeps the quiet limits until then.
        </Notice>

        <p className="muted">
          Rather use a print you need anyway? Turn on A/B test mode under <a href={`#${PATHS.quiet}`}>Quiet a file</a>. It needs 40 layers and about 20 minutes or more.
        </p>
      </section>
    </>
  );
}
