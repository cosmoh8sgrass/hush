import { useEffect, useState } from 'react';
import { DownloadIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { QrCode } from '../components/QrCode';
import { isCancelled, runHush, type PlateOutcome } from '../engine';
import { useCommon } from '../i18n/common';
import { InCommon } from '../i18n/common/InCommon';
import type { LinkTo } from '../i18n/en';
import { EngineErrorText } from '../i18n/EngineErrorText';
import { useLinkLanguage, usePart } from '../i18n/language';
import { en } from '../i18n/test/en';
import { runtimeUtcOffset } from '../lib/format';
import { MAPPING_TOPIC_URL } from '../components/PrintSteps';
import { meterLink, PATHS } from '../lib/route';
import { RESULT_FORM_URL } from '../meter/send';
import { QUIET_LEVELS } from '../lib/levels';
import { fetchSample, LEVELS_PRINT, SAMPLE_PRINTS, type SamplePrint } from './tool/samples';

interface TestPrint {
  sample: SamplePrint;
  /** Tries every level in turn instead of Night alone. */
  allLevels?: boolean;
  fileName: string;
}

const TESTS: readonly TestPrint[] = [
  { sample: SAMPLE_PRINTS[1]!, fileName: 'hush-test-one-colour.gcode' },
  { sample: SAMPLE_PRINTS[0]!, fileName: 'hush-test-four-colour.gcode' },
  { sample: LEVELS_PRINT, allLevels: true, fileName: 'hush-test-levels.gcode' },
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
  const run = await runHush(file, { level: 'night', abTest: true, ...(test.allLevels ? { abLevels: QUIET_LEVELS } : {}), startAt, utcOffsetMinutes: runtimeUtcOffset(startAt) }, signal);
  const outcome = run.plates[0]!;
  // The printer lists only plain G-code, not a .gcode.3mf.
  return { url: URL.createObjectURL(outcome.gcode), fileName: test.fileName, outcome };
}

export function TestPage() {
  return (
    <InCommon>
      <TestPrints />
    </InCommon>
  );
}

function TestPrints() {
  const t = usePart('test') ?? en;
  const { format } = useCommon();
  const langOf = useLinkLanguage();
  const [choice, setChoice] = useState(0);
  const [state, setState] = useState<Ready | { failed: unknown } | null>(null);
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
        if (!controller.signal.aborted && !isCancelled(error)) setState({ failed: error });
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [test]);

  const ready = state && 'url' in state ? state : null;
  const link = ready ? meterLink(location.href, ready.outcome.meterPlan) : null;
  const seconds = ready?.outcome.report.after.time ?? null;
  const blocks = ready?.outcome.report.abBlocks?.length ?? null;

  const linkTo =
    (href: string): LinkTo =>
    (words) => (
      <a href={href} hrefLang={langOf(href)} rel={href.startsWith('https:') ? 'noreferrer' : undefined}>
        {words}
      </a>
    );

  return (
    <>
      <PageTop title={t.title} lede={t.lede} />
      <section className="page test-page">

        <fieldset className="choice-cards">
          <legend>{t.pick}</legend>
          {TESTS.map(({ sample }, i) => {
            const words = t.prints[sample.id];
            return (
              <label key={sample.id} className="choice-card">
                <input className="sr-only" type="radio" name="test-print" checked={choice === i} onChange={() => setChoice(i)} />
                <span className="choice-card__body">
                  <strong>{words.title}</strong>
                  <span>{words.answers}</span>
                  <span>{words.needs(sample.grams)}</span>
                  {choice === i && seconds !== null ? <span>{t.about(format.duration(seconds))}</span> : null}
                </span>
              </label>
            );
          })}
        </fieldset>

        {state && 'failed' in state ? (
          <Notice tone="error" title={t.failed}>
            <EngineErrorText error={state.failed} />
          </Notice>
        ) : null}

        <ol className="test-steps">
          <li>
            <h2>{t.file.title}</h2>
            <p>
              <a className="button button--primary button--large" href={ready?.url} download={ready?.fileName} aria-disabled={ready === null}>
                <DownloadIcon size={18} /> {ready ? t.file.download : t.file.making}
              </a>
            </p>
            <p>{t.file.text}</p>
          </li>
          <li>
            <h2>{t.meter.title}</h2>
            <div className="test-steps__meter">
              <div>
                <p>{t.meter.scan(blocks)}</p>
                {link ? <p>{t.meter.here(linkTo(link))}</p> : null}
              </div>
              {link ? <QrCode text={link} label={t.meter.code} /> : null}
            </div>
          </li>
          <li>
            <h2>{t.start.title}</h2>
            <p>
              {t.start.text}
              {test.sample.toolChanges > 0 ? (
                <>
                  {format.gap}
                  {t.start.colours(linkTo(MAPPING_TOPIC_URL))}
                </>
              ) : null}
            </p>
          </li>
          <li>
            <h2>{t.post.title}</h2>
            <p>
              {test.allLevels ? t.post.levels : t.post.difference}
              {format.gap}
              {t.post.how(linkTo(RESULT_FORM_URL))}
            </p>
          </li>
        </ol>

        <Notice tone="info" title={t.before.title}>
          {t.before.text}
        </Notice>

        <p className="muted">{t.own(linkTo(`#${PATHS.quiet}`))}</p>
      </section>
    </>
  );
}
