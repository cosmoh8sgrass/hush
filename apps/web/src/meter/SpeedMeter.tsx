import { useEffect, useMemo, useRef, useState } from 'react';
import { exportRecording, importRecording, readSpeedCheck, type Recording } from '@u1-hush/acoustics';
import { speedCheckFile } from '@u1-hush/core';
import { DownloadIcon } from '../components/icons';
import { saveBlob } from '../lib/download';
import { formatElapsed } from '../lib/format';
import type { MicInput } from './audio';
import { LevelMeter } from './components';
import { SpeedChangeView } from './SpeedChangeView';
import { SpeedView } from './SpeedView';
import { clippingNow, LiveNotices, MovedNotice, PlaceAndCheck, PlaceList, Step, Stopped } from './steps';
import { newId } from './store';
import { useMeterRun } from './useMeterRun';

/** How often the recording is searched for the check. */
const LOOK_SECONDS = 4;
/** A phone that is forgotten on the shelf stops by itself. */
const LONGEST_SECONDS = 45 * 60;

/** The phone listens while the empty printer drives one speed after another, and says which of them are loud. */
export function SpeedMeter({ mic, onBusy }: { mic: MicInput; onBusy: (busy: boolean) => void }) {
  const run = useMeterRun(mic, onBusy);
  const { state, live, wakeLock, session } = run;
  const { fileName, gcode, plan } = useMemo(speedCheckFile, []);
  const [finished, setFinished] = useState<{ id: string; recording: Recording } | null>(null);
  /** The check before the owner changed something, to hold the next one against. */
  const [before, setBefore] = useState<Recording | null>(null);
  const recording = state.phase === 'recording';
  const minutes = Math.round(plan.totalSeconds / 60);

  const stop = async (): Promise<void> => {
    const result = await run.finish();
    if (!result) return;
    // As its file holds it, so that the page says the same when it is opened again.
    setFinished({ id: newId('speeds', Date.now()), recording: importRecording(exportRecording({ ...result, plan, sync: undefined })) });
    run.dispatch({ type: 'analysed', outcome: null });
  };

  const looked = useRef(0);
  useEffect(() => {
    if (!recording || !session || live.elapsedSeconds < plan.totalSeconds) return;
    if (Math.abs(live.elapsedSeconds - looked.current) < LOOK_SECONDS) return;
    looked.current = live.elapsedSeconds;
    if (live.elapsedSeconds > LONGEST_SECONDS || readSpeedCheck(session.snapshot(), plan)) void stop();
  });

  const again = (compare: boolean): void => {
    setBefore(compare && finished ? finished.recording : null);
    setFinished(null);
    run.startOver();
  };

  return (
    <>
      <ol className="hm-steps">
        <PlaceAndCheck
          run={run}
          place={
            <>
              {before ? (
                <div className="hm-callout">
                  <p>
                    <strong>Change that one thing now,</strong> and put the phone back on the marked spot. The file is still {fileName}. This check will be held against the one before.
                  </p>
                </div>
              ) : (
                <>
                  <p>
                    <strong>First, put this file on the printer.</strong> Upload it in Fluidd, or copy it to a USB stick. Do not start it yet.
                  </p>
                  <button type="button" className="button button--large hm-wide" onClick={() => saveBlob(new Blob([gcode], { type: 'text/plain' }), fileName)}>
                    <DownloadIcon size={18} /> Download {fileName}
                  </button>
                </>
              )}
              <p>
                <strong>Then clear the plate,</strong> and make sure the printer is in normal mode, not in quiet mode. The file homes X and Y, takes toolhead 1 and moves it in the
                air for {minutes} minutes. It uses no filament and turns no heater on.
              </p>
              <PlaceList still="In the same spot until the printer has parked." />
            </>
          }
          next={
            <p>
              Start the meter first, then the file on the printer. The room should stay quiet for about <strong>{minutes + 2} minutes</strong>.
            </p>
          }
          onStart={() => {
            looked.current = 0;
            void run.start(null);
          }}
        />

        <Step step="record" number={3} title="Start the file on the printer" state={state}>
          {state.phase === 'starting' ? <p role="status">Starting the meter.</p> : null}
          {recording ? (
            <div className="hm-live">
              <div className="hm-callout">
                <p role="status">
                  <strong>Now start {fileName} on the printer.</strong> You need not tap anything here: the meter finds the check by its rhythm, and stops by itself about 10 seconds
                  after its end.
                </p>
                <p className="hm-countdown hm-num" aria-label="Listening for">
                  {formatElapsed(Math.floor(live.elapsedSeconds))}
                </p>
              </div>
              <LevelMeter db={live.db} clipping={clippingNow(live)} />
              {wakeLock === false ? <p className="small muted">This browser does not keep the screen on. Keep it on yourself.</p> : null}
              <MovedNotice moves={run.moves} cost="Levels from two places cannot be compared. If the check was running already, start over." />
              <LiveNotices live={live} gapAdvice="The screen locked, or this page went to the background. Keep the screen on and this page open." />
              <div className="hm-actions">
                {live.elapsedSeconds > plan.totalSeconds ? (
                  <button type="button" className="button button--large" onClick={() => void stop()}>
                    Stop: the printer has parked
                  </button>
                ) : null}
                <button type="button" className="button button--quiet button--large" onClick={run.startOver}>
                  Give up
                </button>
              </div>
            </div>
          ) : null}
        </Step>

        <Step step="result" number={4} title="Your printer's speeds" state={state}>
          {state.phase === 'analysing' ? <p role="status">Working out the result.</p> : null}
          {state.phase === 'done' && finished && before ? (
            <>
              <h3>Before and after</h3>
              <SpeedChangeView key={finished.id} first={{ recording: before }} second={{ recording: finished.recording }} />
              <h3>This check on its own</h3>
            </>
          ) : null}
          {state.phase === 'done' && finished ? <SpeedView key={finished.id} recording={finished.recording} keep={{ id: finished.id, kind: 'speeds' }} onAgain={again} /> : null}
        </Step>
      </ol>
      <Stopped run={run} />
    </>
  );
}
