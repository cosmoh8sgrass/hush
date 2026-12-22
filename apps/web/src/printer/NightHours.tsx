import { useEffect, useId, useRef, useState } from 'react';
import { minuteOf, nightProblem, nightStatus, removeNight, setNight, withSettings } from '@u1-hush/printer';
import type { NightHours, NightStatus } from '@u1-hush/printer';
import { REPO_URL } from '../components/Chrome';
import { CodeBlock } from '../components/CodeBlock';
import { Notice } from '../components/Notice';
import { DownloadIcon } from '../components/icons';
import { saveBlob } from '../lib/download';
import { LEVEL_LOOK, QUIET_LEVELS } from '../lib/levels';
import { LOCAL_MODE } from './local';
import { NightStrip } from './NightStrip';
import { PrinterAddress } from './PrinterAddress';
import { usePrinter } from './usePrinter';

const CLI_URL = `${REPO_URL}/tree/main/packages/cli`;

/** The macro pack is 45 KB of text that only this card needs, so it is fetched when it is used. */
async function macroPack(): Promise<string> {
  return (await import('../../../../firmware/hush.cfg?raw')).default;
}

function hoursLong({ start, end }: { start: string; end: string }): string {
  const minutes = ((minuteOf(end) ?? 0) - (minuteOf(start) ?? 0) + 1440) % 1440;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** Set the hours. The same panel on the hosted page and in local mode. */
function Picker({ night, onChange }: { night: NightHours; onChange: (night: NightHours) => void }) {
  const name = useId();
  return (
    <div className="night-hours__panel on-night">
      <NightStrip start={night.start} end={night.end} label={LEVEL_LOOK[night.level].name} onChange={(hours) => onChange({ ...night, ...hours })} />
      <div className="night-hours__fields">
        <label className="field">
          <span className="field__label">Quiet from</span>
          <input type="time" value={night.start} onChange={(e) => onChange({ ...night, start: e.target.value })} />
        </label>
        <label className="field">
          <span className="field__label">until</span>
          <input type="time" value={night.end} onChange={(e) => onChange({ ...night, end: e.target.value })} />
        </label>
        <fieldset className="segments">
          <legend className="sr-only">How quiet</legend>
          {QUIET_LEVELS.map((id) => (
            <label key={id}>
              <input className="sr-only" type="radio" name={name} checked={night.level === id} onChange={() => onChange({ ...night, level: id })} />
              <span>{LEVEL_LOOK[id].name}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </div>
  );
}

/** The hosted page may not talk to a printer, so it gives the file and the steps, or one command that does them. */
function ByHand({ night, problem }: { night: NightHours; problem: string | null }) {
  const [failed, setFailed] = useState(false);
  const save = async (): Promise<void> => {
    try {
      const text = withSettings(await macroPack(), { night, clockOffset: 0 });
      saveBlob(new Blob([text], { type: 'text/plain' }), 'hush.cfg');
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  return (
    <>
      <div className="night-hours__do">
        <button type="button" className="button button--primary" disabled={problem !== null} onClick={() => void save()}>
          <DownloadIcon size={18} /> Download hush.cfg with these hours
        </button>
        <p className="muted small" role="status">
          {failed ? 'The file could not be loaded. Check your connection and try again.' : (problem ?? 'A text file for the printer. Your hours are already in it.')}
        </p>
      </div>
      <h3>Put it on the printer, once</h3>
      <ol className="print-steps">
        <li>
          On the touchscreen, turn on <strong>Advanced Mode</strong> (Settings, Maintenance).
        </li>
        <li>
          Open the printer's address in a browser on the same network. Its own page, Fluidd, opens. Go to <strong>Configuration</strong> and upload{' '}
          <code>hush.cfg</code>.
        </li>
        <li>
          Open <code>printer.cfg</code> there. Below its first line, <code>[include fluidd.cfg]</code>, add this line:
          <CodeBlock lines={['[include hush.cfg]']} label="Line to add to printer.cfg" />
        </li>
        <li>
          Press <strong>Save and restart</strong>. Do this while nothing prints.
        </li>
        <li>
          In Fluidd's console, type <code>HUSH_CLOCK</code>. It says the time your night hours go by. If that is wrong, <code>HUSH_CLOCK NOW=21:45</code> with your own time
          corrects it, and tells you the line to change in the file.
        </li>
      </ol>
      <p className="muted small">
        With the Extended Firmware, upload the file to <code>extended/klipper</code> instead and skip the line in <code>printer.cfg</code>. A Snapmaker firmware update
        removes the line; add it again afterwards.
      </p>
      <h3>Or let one command do it</h3>
      <CodeBlock lines={[`hush night ${night.start}-${night.end} --level ${night.level} --printer 192.168.1.42`]} label="Command that sets the night hours on the printer" />
      <p>
        <a href={CLI_URL} rel="noreferrer">
          The hush command
        </a>{' '}
        runs on your computer. It does every step above except the touchscreen one, corrects a printer clock that is wrong, and puts everything back if the firmware does
        not accept the file. <code>hush ui</code> opens this page with a button that does the same.
      </p>
    </>
  );
}

type Job =
  | { state: 'idle' }
  | { state: 'busy'; step: string }
  | { state: 'done'; title: string; text: string }
  | { state: 'failed'; message: string };

function sayApart(minutes: number): string {
  const all = Math.abs(minutes);
  const long = `${all >= 60 ? `${Math.floor(all / 60)} h ` : ''}${all % 60 ? `${all % 60} min ` : ''}`;
  return `The printer's own clock is ${long}${minutes > 0 ? 'behind' : 'ahead'}. Hush allows for that.`;
}

/** Local mode: the page does the whole installation, and can take it off again. */
function OnThePrinter({ night, problem, onLoaded }: { night: NightHours; problem: string | null; onLoaded: (night: NightHours) => void }) {
  const { connection, address, check } = usePrinter();
  const [status, setStatus] = useState<NightStatus | null>(null);
  const [job, setJob] = useState<Job>({ state: 'idle' });
  const base = connection.status === 'ok' ? connection.base : null;
  const ready = connection.status === 'ok' && connection.info.state === 'ready';
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;

  // A stored address is tested once on arrival, so the button is ready without a click.
  useEffect(() => {
    if (address.trim() !== '' && connection.status === 'idle') void check();
    // Only on arrival: later address edits wait for the owner to press the button.
  }, []);

  useEffect(() => {
    if (base === null || !ready) {
      setStatus(null);
      return;
    }
    let live = true;
    nightStatus(base).then(
      (next) => {
        if (!live) return;
        setStatus(next);
        if (next.night) loaded.current(next.night);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [base, ready]);

  const run = async (work: (base: string, onStep: (step: string) => void) => Promise<Job>): Promise<void> => {
    if (base === null) return;
    setJob({ state: 'busy', step: 'Looking at the printer' });
    let next: Job;
    try {
      next = await work(base, (step) => setJob({ state: 'busy', step }));
    } catch (error) {
      next = { state: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
    setJob(next);
    // The buttons for the macros are on the same page and depend on what is installed now.
    void check();
    setStatus(await nightStatus(base).catch(() => null));
  };

  const set = (hours: NightHours | null) =>
    run(async (to, onStep) => {
      const change = await setNight(to, await macroPack(), hours, { onStep });
      const files = `Changed on the printer: ${change.written.join(', ')}.${change.backup ? ` The file as it was is kept there as ${change.backup}.` : ''}`;
      return hours
        ? {
            state: 'done',
            title: `Every print is quiet from ${hours.start} to ${hours.end}.`,
            text: `Start your prints as always. ${change.clockCorrected ? `${sayApart(change.clockCorrected)} ` : ''}${files}`,
          }
        : { state: 'done', title: 'Night hours are off.', text: `The macros stay on the printer for switching by hand. ${files}` };
    });

  const remove = () =>
    run(async (to, onStep) => {
      const { removed } = await removeNight(to, { onStep });
      return { state: 'done', title: 'Hush is off the printer.', text: removed.length > 0 ? `Removed: ${removed.join(', ')}.` : 'There was nothing to remove.' };
    });

  const busy = job.state === 'busy';
  const same = status?.night != null && status.night.start === night.start && status.night.end === night.end && status.night.level === night.level;
  return (
    <>
      <PrinterAddress />
      <div className="night-hours__do">
        <button type="button" className="button button--primary" disabled={!ready || busy || problem !== null || same} onClick={() => void set(night)}>
          {status?.night ? (same ? 'These hours are set' : 'Change the night hours') : 'Set the night hours on my printer'}
        </button>
        {status?.night ? (
          <button type="button" className="button" disabled={busy} onClick={() => void set(null)}>
            Turn night hours off
          </button>
        ) : null}
        {status?.installed ? (
          <button type="button" className="button button--quiet" disabled={busy} onClick={() => void remove()}>
            Take Hush off the printer
          </button>
        ) : null}
        <p className="muted small" role="status">
          {busy
            ? `${job.step}…`
            : (problem ??
              (!ready
                ? 'Test the connection first.'
                : status?.installed
                  ? `The clock Hush goes by on the printer: ${status.clock ?? 'not set yet'}.`
                  : 'Puts hush.cfg on the printer, adds one line to printer.cfg and restarts its firmware. If the firmware does not accept it, everything is put back.'))}
        </p>
      </div>
      {status?.vibration === 'uncalibrated' || status?.vibration === 'off' ? (
        <Notice tone="info" title="Your printer has its own fix for motor vibration, and it is off.">
          {status.vibration === 'uncalibrated' ? (
            <>
              On the touchscreen, open <strong>Settings</strong>, then <strong>Device Calibration</strong>, and run Motor Vibration Compensation once. It works together with Hush.
            </>
          ) : (
            <>
              Motor Vibration Compensation is calibrated but switched off. <code>PHASE_STEPPING_AUTO_ENABLE ENABLE=1</code> in the printer's console switches it on.
            </>
          )}
        </Notice>
      ) : null}
      {job.state === 'done' ? (
        <Notice tone="good" title={job.title} live>
          {job.text}
        </Notice>
      ) : null}
      {job.state === 'failed' ? (
        <Notice tone="error" title="That did not work.">
          {job.message}
        </Notice>
      ) : null}
    </>
  );
}

/** Night hours that live on the printer: every print in them runs quiet, whatever file it is. */
export function NightHoursCard() {
  const [night, setNightHours] = useState<NightHours>({ start: '22:00', end: '07:00', level: 'night' });
  const problem = nightProblem(night.start, night.end);
  return (
    <div className="night-hours">
      <Picker night={night} onChange={setNightHours} />
      <p className="night-hours__says" role="status">
        {problem ?? (
          <>
            From {night.start} to {night.end}, <strong>{hoursLong(night)} every night</strong>, every print runs at {LEVEL_LOOK[night.level].name}. Outside those hours it runs
            as sliced.
          </>
        )}
      </p>
      {LOCAL_MODE ? <OnThePrinter night={night} problem={problem} onLoaded={setNightHours} /> : <ByHand night={night} problem={problem} />}
    </div>
  );
}
