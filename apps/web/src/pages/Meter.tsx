import { useEffect, useMemo, useRef, useState } from 'react';
import { decodePlan, planAmbiguity, planBlocks, type PlanTimeline } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { UploadIcon } from '../components/icons';
import { formatDuration } from '../lib/format';
import { levelKey } from '../lib/levels';
import { PATHS, planFromRoute, type Route } from '../lib/route';
import { MicInput, microphoneAvailable } from '../meter/audio';
import { CompareMeter } from '../meter/CompareMeter';
import { PlanStrip, ResultView, blockLabel } from '../meter/components';
import { readRecordingFile } from '../meter/files';
import { abOutcome, type Outcome } from '../meter/outcome';
import { PlanMeter } from '../meter/PlanMeter';
import { sampleOutcome } from '../meter/sample';
import '../styles/meter.css';

type PlanState = { status: 'none' } | { status: 'ready'; plan: PlanTimeline } | { status: 'unreadable'; message: string };

function readPlan(encoded: string | null): PlanState {
  if (encoded === null) return { status: 'none' };
  try {
    return { status: 'ready', plan: decodePlan(encoded) };
  } catch (error) {
    return { status: 'unreadable', message: error instanceof Error ? error.message : String(error) };
  }
}

/** A result that did not come from a measurement on this page: the sample, or a saved file. */
interface Shown {
  outcome: Outcome;
  title: string;
  sample: boolean;
}

export function MeterPage({ route }: { route: Route }) {
  const encoded = planFromRoute(route);
  const plan = useMemo(() => readPlan(encoded), [encoded]);
  const mic = useRef<MicInput | null>(null);
  mic.current ??= new MicInput();
  const [shown, setShown] = useState<Shown | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const shownRef = useRef<HTMLElement | null>(null);
  const canListen = useMemo(() => microphoneAvailable(), []);

  useEffect(() => {
    const input = mic.current;
    return () => input?.close();
  }, []);

  useEffect(() => {
    if (shown) shownRef.current?.scrollIntoView({ block: 'start' });
  }, [shown]);

  const showSample = (): void => {
    setFileError(null);
    setShown({ outcome: sampleOutcome(), title: 'Sample result', sample: true });
  };

  const openFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setFileError(null);
    try {
      const recording = await readRecordingFile(file);
      const filePlan = recording.plan ?? (plan.status === 'ready' ? plan.plan : null);
      if (!filePlan) {
        setFileError('This recording has no plan with it. To compare it with another one, use "Open a saved file" under Compare two prints.');
        return;
      }
      setShown({ outcome: abOutcome(recording, filePlan), title: `Saved recording: ${file.name}`, sample: false });
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <section className="page page--narrow hush-meter">
      <header className="page__head">
        <h1>Noise meter</h1>
        <p className="lede">Measure with a phone how much quieter a print is in quiet mode than in normal mode.</p>
        <p className="hm-privacy">The sound is turned into levels on this phone. No audio is stored, and nothing is sent anywhere.</p>
      </header>

      {canListen ? null : (
        <Notice tone="warning" title="This browser cannot use the microphone on this page.">
          The page must be opened over https in a current browser. You can still open a saved recording or see a sample result.
        </Notice>
      )}

      {shown ? (
        <section className="panel hm-panel" ref={shownRef} aria-label={shown.title}>
          <div className="hm-panel__head">
            <h2>{shown.title}</h2>
            <button type="button" className="button button--small" onClick={() => setShown(null)}>
              Close
            </button>
          </div>
          <ResultView outcome={shown.outcome} fileLabels={['ab']} sample={shown.sample} />
        </section>
      ) : null}

      {plan.status === 'ready' ? (
        <>
          <PlanSummary plan={plan.plan} />
          <PlanMeter plan={plan.plan} mic={mic.current} />
        </>
      ) : null}

      {plan.status === 'unreadable' ? (
        <Notice tone="error" title="The plan in this link could not be read.">
          {plan.message}. Scan the QR code again, or copy the whole link.
        </Notice>
      ) : null}

      {plan.status !== 'ready' ? (
        <>
          <section className="panel hm-panel">
            <h2>Best: an A/B test print</h2>
            <p>
              Hush can make one print switch back and forth between normal and quiet blocks. One recording of that print compares the
              two in the same room, with the same phone, in the same spot. Make the file with A/B test mode on the{' '}
              <a href={`#${PATHS.quiet}`}>Quiet a file</a> page, then open the meter link from its result on this phone, or scan its QR
              code.
            </p>
          </section>
          <CompareMeter mic={mic.current} />
        </>
      ) : null}

      <section className="panel hm-panel">
        <h2>Other things you can do</h2>
        <div className="hm-actions">
          <button type="button" className="button button--large" onClick={showSample}>
            See a sample result
          </button>
          <label className="button button--large hm-file">
            <UploadIcon size={18} /> Open a saved recording
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void openFile(e.currentTarget.files?.[0])} />
          </label>
        </div>
        <p className="small muted">
          The sample is a simulated recording, not a printer, put through the real analysis. A saved recording is a file from
          "Download data".
        </p>
        {fileError ? <Notice tone="error">{fileError}</Notice> : null}
      </section>

      <section className="panel hm-panel">
        <h2>What the number means</h2>
        <p>
          Phone microphones are not calibrated, so the meter does not show a true sound level. It shows dBFS(A): decibels relative to
          this phone's own maximum, weighted like a sound level meter. On its own that level means nothing.
        </p>
        <p>
          The difference between two levels from the same phone in the same spot is a real difference in decibels, and that is the
          result: quiet minus normal. 3 dB less is half the sound power. About 10 dB less sounds roughly half as loud.
        </p>
        <p>
          If the recording is too weak to tell (too few blocks, the plan not found, an overloaded microphone, gain control, or the
          phone stopped listening), the meter says so instead of showing a number.
        </p>
        <p>Nobody has measured a Snapmaker U1 with Hush yet. Every posted result helps.</p>
      </section>
    </section>
  );
}

function PlanSummary({ plan }: { plan: PlanTimeline }) {
  const blocks = planBlocks(plan);
  const quiet = blocks.filter((b) => b.quiet);
  const quietSeconds = quiet.reduce((t, b) => t + b.end - b.start, 0);
  const levels = Array.from(new Set(blocks.map((b) => b.level)));
  const regular = planAmbiguity(plan).regular;
  return (
    <section className="panel hm-panel" aria-label="This print's plan">
      <h2>This print's plan</h2>
      <p>
        About {formatDuration(plan.totalSeconds)}: {blocks.length} blocks, {quiet.length} of them quiet ({formatDuration(quietSeconds)} in
        all).
      </p>
      <PlanStrip plan={plan} />
      <ul className="legend" aria-label="Legend">
        {levels.map((l) => (
          <li key={l}>
            <span className={`legend__swatch level-fill--${levelKey(l)}`} aria-hidden="true" />
            {blockLabel(l)}
          </li>
        ))}
      </ul>
      {regular ? (
        <Notice tone="warning" title="The blocks in this plan are nearly the same length.">
          The meter may not be able to tell which blocks were the quiet ones. Start the meter before the print to help it.
        </Notice>
      ) : null}
    </section>
  );
}
