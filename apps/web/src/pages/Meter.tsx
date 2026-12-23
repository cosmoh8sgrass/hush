import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { decodePlan, isSpeedCheck, planBlocks, type PlanTimeline, type Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { UploadIcon } from '../components/icons';
import { formatDuration } from '../lib/format';
import { levelKey } from '../lib/levels';
import { planFromRoute, type Route } from '../lib/route';
import { MicInput, microphoneAvailable } from '../meter/audio';
import { CompareMeter } from '../meter/CompareMeter';
import { PlanStrip, ResultView, blockLabel } from '../meter/components';
import { Drafts, type OpenDraft } from '../meter/Drafts';
import { Earlier } from '../meter/Earlier';
import { readRecordingFile, RECORDING_FILES } from '../meter/files';
import { comparedAs, KIND_TITLE, outcomeOf, sideBySide, whenText, type Past, type SideBySide } from '../meter/history';
import type { KeepAs } from '../meter/Keep';
import { ModeCards } from '../meter/ModeCards';
import { modeFromRoute, modeLink } from '../meter/modes';
import { NightMeter } from '../meter/NightMeter';
import { NightView } from '../meter/NightView';
import { abOutcome, type Outcome } from '../meter/outcome';
import { PlanMeter } from '../meter/PlanMeter';
import { QuickMeter } from '../meter/QuickMeter';
import { sampleOutcome, sampleSpeeds } from '../meter/sample';
import { SideBySideView } from '../meter/SideBySide';
import { SpeakerTestPanel } from '../meter/SpeakerTest';
import { SpeedChangeView, type Checked } from '../meter/SpeedChangeView';
import { SpeedMeter } from '../meter/SpeedMeter';
import { SpeedView } from '../meter/SpeedView';
import { deleteDraft, readRecordings, type Measurement } from '../meter/store';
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

/** A result that did not come from a measurement on this page just now: the sample, a saved file, an unfinished recording, an earlier one. */
type Shown =
  | ({ title: string; keep: KeepAs | null; onKept?: () => void } & ({ kind: 'outcome'; outcome: Outcome; sample: boolean } | { kind: 'night' | 'speeds'; recording: Recording }))
  | { title: string; kind: 'sides'; sides: SideBySide }
  | { title: string; kind: 'change'; first: Checked; second: Checked };

/** A plan of alternating blocks is an A/B test; any other print is not one, and its link is for the night. */
const isTest = (plan: PlanTimeline): boolean => !plan.progress && !isSpeedCheck(plan) && planBlocks(plan).length >= 4;

/** What a recording shows: a comparison when it holds an A/B test, the speeds of a speed check, a log of its hours otherwise. */
function resultOf(recording: Recording, plan: PlanTimeline | null): { kind: 'outcome'; outcome: Outcome; sample: false } | { kind: 'night' | 'speeds'; recording: Recording } {
  if (recording.plan && isSpeedCheck(recording.plan)) return { kind: 'speeds', recording };
  if (plan && isTest(plan)) return { kind: 'outcome', outcome: abOutcome(recording, plan), sample: false };
  return { kind: 'night', recording };
}

export function MeterPage({ route }: { route: Route }) {
  const encoded = planFromRoute(route);
  const plan = useMemo(() => readPlan(encoded), [encoded]);
  const mic = useRef<MicInput | null>(null);
  mic.current ??= new MicInput();
  const [shown, setShown] = useState<Shown | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const shownRef = useRef<HTMLElement | null>(null);
  const mode = modeFromRoute(route) ?? (plan.status === 'ready' && !isTest(plan.plan) ? 'night' : null);
  /** While the microphone listens, nothing on the page may lead away from it. */
  const [busy, setBusy] = useState(false);
  const [resume, setResume] = useState<OpenDraft | null>(null);
  const onBusy = useCallback((value: boolean) => setBusy(value), []);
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
    setShown({ kind: 'outcome', outcome: sampleOutcome(), title: 'Sample result', keep: null, sample: true });
  };

  const showSampleSpeeds = (): void => {
    setFileError(null);
    setShown({ kind: 'speeds', recording: sampleSpeeds(), title: 'Sample result', keep: null });
  };

  const showSampleChange = (): void => {
    setFileError(null);
    setShown({ kind: 'change', first: { recording: sampleSpeeds() }, second: { recording: sampleSpeeds(true) }, title: 'Sample: before and after' });
  };

  const openFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setFileError(null);
    try {
      const recording = await readRecordingFile(file);
      const filePlan = recording.plan ?? (plan.status === 'ready' ? plan.plan : null);
      setShown({ title: `Saved recording: ${file.name}`, keep: null, ...resultOf(recording, filePlan) });
    } catch (error) {
      fail(error);
    }
  };

  const showDraft = ({ draft, recording }: OpenDraft): void => {
    setShown({
      title: draft.kind === 'night' ? 'Unfinished night log' : 'Unfinished measurement',
      keep: { id: draft.id, kind: draft.kind },
      // Kept as a finished measurement from then on, so it is not offered as an unfinished one again.
      onKept: () => void deleteDraft(draft.id).catch(() => undefined),
      ...(draft.kind === 'night' ? { kind: 'night' as const, recording } : resultOf(recording, recording.plan ?? null)),
    });
  };
  const fail = (error: unknown): void => setFileError(error instanceof Error ? error.message : String(error));

  const showEarlier = async (measurement: Measurement): Promise<void> => {
    setFileError(null);
    try {
      const recordings = await readRecordings(measurement.id);
      const { id, kind, roomDb, conditions } = measurement;
      const head = { title: `${KIND_TITLE[kind]}, ${whenText(measurement.startedAt)}`, keep: { id, kind, roomDb, conditions } };
      setShown(kind === 'night' || kind === 'speeds' ? { ...head, kind, recording: recordings[0]! } : { ...head, kind: 'outcome', outcome: outcomeOf(measurement, recordings), sample: false });
    } catch (error) {
      fail(error);
    }
  };

  const compareEarlier = async (first: Measurement, second: Measurement): Promise<void> => {
    setFileError(null);
    try {
      if (comparedAs(first.kind) === 'speeds') {
        const [a, b] = await Promise.all([first, second].map(async ({ id, conditions }): Promise<Checked> => ({ recording: (await readRecordings(id))[0]!, conditions })));
        setShown({ kind: 'change', title: 'Two speed checks, before and after', first: a!, second: b! });
        return;
      }
      const [a, b] = await Promise.all([first, second].map(async (measurement): Promise<Past> => ({ measurement, outcome: outcomeOf(measurement, await readRecordings(measurement.id)) })));
      setShown({ kind: 'sides', title: 'Two measurements side by side', sides: sideBySide(a!, b!) });
    } catch (error) {
      fail(error);
    }
  };

  const goOn = (open: OpenDraft): void => {
    setResume(open);
    location.hash = modeLink('night', open.draft.plan);
  };

  return (
    <>
      <PageTop
        title="Noise meter"
        lede="Measure with a phone how much quieter a print is in quiet mode than in normal mode. No audio is stored, and nothing is sent anywhere."
      />
      <section className="page page--narrow hush-meter">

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
            {shown.kind === 'sides' ? (
              <SideBySideView sides={shown.sides} />
            ) : shown.kind === 'change' ? (
              <SpeedChangeView first={shown.first} second={shown.second} />
            ) : shown.kind === 'outcome' ? (
              <ResultView key={shown.keep?.id ?? shown.title} outcome={shown.outcome} keep={shown.keep} onKept={shown.onKept} fileLabels={shown.outcome.recordings.length > 1 ? ['normal', 'quiet'] : [shown.keep?.kind ?? 'ab']} sample={shown.sample} />
            ) : shown.kind === 'speeds' ? (
              <SpeedView key={shown.keep?.id ?? shown.title} recording={shown.recording} keep={shown.keep} onKept={shown.onKept} />
            ) : (
              <NightView key={shown.keep?.id ?? shown.title} recording={shown.recording} keep={shown.keep} onKept={shown.onKept} onChange={(recording) => setShown({ ...shown, recording })} />
            )}
          </section>
        ) : null}

        {mode === null && !busy ? <Drafts onShow={showDraft} onGoOn={goOn} /> : null}

        {mode && !busy ? (
          <a className="hm-back" href={modeLink(null, plan.status === 'ready' && isTest(plan.plan) ? encoded : null)}>
            All measurements
          </a>
        ) : null}

        {mode === null && plan.status === 'ready' ? (
          <>
            <PlanSummary plan={plan.plan} />
            <PlanMeter plan={plan.plan} mic={mic.current} onBusy={onBusy} />
            {busy ? null : (
              <p className="small">
                Or <a href={modeLink('night', encoded)}>log the whole night</a> with this print's schedule.
              </p>
            )}
          </>
        ) : null}

        {plan.status === 'unreadable' ? (
          <Notice tone="error" title="The plan in this link could not be read.">
            {plan.message}. Scan the QR code again, or copy the whole link.
          </Notice>
        ) : null}

        {mode === 'quick' ? (
          <>
            <section className="panel hm-panel">
              <h2>Quick test</h2>
              <p>
                One print, normal and quiet in turns, switched by you. The meter compares each stretch with the ones next to it, so the
                room and the phone cancel out. It is about the part of the print you listen to; an{' '}
                <a href={modeLink('ab')}>A/B test print</a> covers a whole one.
              </p>
            </section>
            <QuickMeter mic={mic.current} onBusy={onBusy} />
          </>
        ) : null}

        {mode === 'speeds' ? (
          <>
            <section className="panel hm-panel">
              <h2>Speed check</h2>
              <p>
                Every printer rings at speeds of its own, so a slower move can be louder than a faster one. The printer drives its empty toolhead at 14 speeds and 4 accelerations, each
                twice, and the phone hears how loud each is. Then you know which limit is worth its time on your printer. Run it before and
                after you put a mat, a paver or other feet under the printer, and you know what that did.
              </p>
              <p className="small muted">
                New, and not yet run on a real U1. Snapmaker's own firmware code read the file on a computer and planned every move to the time this page expects.
              </p>
              {busy ? null : (
                <div className="hm-actions">
                  <button type="button" className="button" onClick={showSampleSpeeds}>
                    See a sample result
                  </button>
                  <button type="button" className="button" onClick={showSampleChange}>
                    See a sample before and after
                  </button>
                </div>
              )}
            </section>
            <SpeedMeter mic={mic.current} onBusy={onBusy} />
          </>
        ) : null}

        {mode === 'night' ? (
          <>
            <section className="panel hm-panel">
              <h2>Night log</h2>
              <p>
                The phone lies by your bed and writes down how loud it is, all night. In the morning you see when it was loud and what stood
                out{plan.status === 'ready' ? ", and which layer of this print was printing then" : ''}. It writes down levels, never sound.
              </p>
            </section>
            <NightMeter key={resume?.draft.id ?? 'new'} plan={plan.status === 'ready' ? plan.plan : null} resume={resume} mic={mic.current} onBusy={onBusy} />
          </>
        ) : null}

        {mode === 'compare' ? <CompareMeter mic={mic.current} onBusy={onBusy} /> : null}

        {mode === null && plan.status !== 'ready' ? <ModeCards /> : null}

        {mode === null && plan.status !== 'ready' && canListen ? <SpeakerTestPanel mic={mic.current} /> : null}

        {mode === null && !busy ? <Earlier resultOpen={shown !== null} onShow={(m) => void showEarlier(m)} onCompare={(a, b) => void compareEarlier(a, b)} /> : null}

        {mode === null && !busy ? (
          <section className="panel hm-panel">
            <h2>Other things you can do</h2>
            <div className="hm-actions">
              <button type="button" className="button button--large" onClick={showSample}>
                See a sample result
              </button>
              <label className="button button--large hm-file">
                <UploadIcon size={18} /> Open a saved recording
                <input type="file" accept={RECORDING_FILES} className="sr-only" onChange={(e) => void openFile(e.currentTarget.files?.[0])} />
              </label>
            </div>
            <p className="small muted">
              The sample is a simulated recording, not a printer, put through the real analysis. A saved recording is a file from
              "Save the data".
            </p>
            {fileError ? <Notice tone="error">{fileError}</Notice> : null}
          </section>
        ) : null}

        {mode !== 'night' && mode !== 'speeds' && !busy ? (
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
              If the recording is too weak to tell (too few blocks, an overloaded microphone, gain control, or the phone stopped
              listening), the meter says so instead of showing a number. "No clear difference" is a result too: please post it.
            </p>
            <p>Nobody has measured a Snapmaker U1 with Hush yet. Every posted result helps.</p>
          </section>
        ) : null}
      </section>
    </>
  );
}

function PlanSummary({ plan }: { plan: PlanTimeline }) {
  const blocks = planBlocks(plan);
  const quiet = blocks.filter((b) => b.quiet);
  const quietSeconds = quiet.reduce((t, b) => t + b.end - b.start, 0);
  const levels = Array.from(new Set(blocks.map((b) => b.level)));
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
    </section>
  );
}
