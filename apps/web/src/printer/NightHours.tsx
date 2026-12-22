import { useEffect, useRef, useState } from 'react';
import {
  LIMIT_RANGES,
  NO_SETTINGS,
  dayWords,
  daysIn,
  endOf,
  formatOwn,
  formatSchedule,
  minuteOf,
  nightStatus,
  parseSchedule,
  removeNight,
  scheduleProblem,
  setNight,
  usesOwn,
  withSettings,
  type NightSchedule,
  type NightStatus,
  type NightWish,
  type OwnLimits,
} from '@u1-hush/printer';
import { REPO_URL } from '../components/Chrome';
import { CodeBlock } from '../components/CodeBlock';
import { Notice } from '../components/Notice';
import { Switch } from '../components/Switch';
import { DownloadIcon } from '../components/icons';
import { saveBlob } from '../lib/download';
import { LOCAL_MODE } from './local';
import { nightLevelName, nightLevelWords } from './nightLevels';
import { FIRST_HOURS, NightPicker, toPick } from './NightPicker';
import { FIRST_OWN, OwnNumbers } from './OwnNumbers';
import { PrinterAddress } from './PrinterAddress';
import { usePrinter } from './usePrinter';

const CLI_URL = `${REPO_URL}/tree/main/packages/cli`;

/** The macro pack is 45 KB of text that only this card needs, so it is fetched when it is used. */
async function macroPack(): Promise<string> {
  return (await import('../../../../firmware/hush.cfg?raw')).default;
}

/** What the card is set to. `own` is left out while no hours use it, so that a printer keeps what it has. */
type Wish = Required<Pick<NightWish, 'lightOff'>> & { hours: string; own?: OwnLimits };

/** The command that does the same as this card. */
function commandOf({ hours, own, lightOff }: Wish): string {
  const { velocity, accel, cover_fan: cover, base = 'night' } = own ?? {};
  const limit = (option: string, value: number | undefined, most: number): string => (value === undefined ? '' : ` --${option} ${value >= most ? 'sliced' : value}`);
  const limits = `${limit('travel', velocity, LIMIT_RANGES.velocity.max)}${limit('accel', accel, LIMIT_RANGES.accel.max)}${limit('cover-fan', cover, LIMIT_RANGES.cover_fan.max)}`;
  return `hush night "${hours || '22:00-07:00=night'}"${limits}${base === 'night' ? '' : ` --level ${base}`}${lightOff ? ' --light-off' : ''} --printer 192.168.1.42`;
}

/** The hosted page may not talk to a printer, so it gives the file and the steps, or one command that does them. */
function ByHand({ wish, problem }: { wish: Wish; problem: string | null }) {
  const [failed, setFailed] = useState(false);
  const save = async (): Promise<void> => {
    try {
      const text = withSettings(await macroPack(), { ...NO_SETTINGS, ...wish, own: wish.own ?? null });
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
          <DownloadIcon size={18} /> Download hush.cfg with these settings
        </button>
        <p className="muted small" role="status">
          {failed ? 'The file could not be loaded. Check your connection and try again.' : (problem ?? 'A text file for the printer. Everything you set here is already in it.')}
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
      <CodeBlock lines={[commandOf(wish)]} label="Command that sets the night hours on the printer" />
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
function OnThePrinter({ wish, problem, onLoaded }: { wish: Wish; problem: string | null; onLoaded: (status: NightStatus) => void }) {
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
        if (next.installed) loaded.current(next);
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

  const set = (wanted: NightWish) =>
    run(async (to, onStep) => {
      const change = await setNight(to, await macroPack(), wanted, { onStep });
      const files = `Changed on the printer: ${change.written.join(', ')}.${change.backup ? ` The file as it was is kept there as ${change.backup}.` : ''}`;
      return wanted.hours !== null
        ? {
            state: 'done',
            title: 'Your settings are on the printer.',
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
  const same =
    status !== null &&
    !status.outdated &&
    status.hours === wish.hours &&
    status.lightOff === wish.lightOff &&
    (wish.own === undefined || formatOwn(status.own) === formatOwn(wish.own));
  return (
    <>
      <PrinterAddress />
      <div className="night-hours__do">
        <button type="button" className="button button--primary" disabled={!ready || busy || problem !== null || same} onClick={() => void set(wish)}>
          {status?.hours != null ? (same ? 'This is set on the printer' : 'Change it on the printer') : 'Set the night hours on my printer'}
        </button>
        {status?.hours != null ? (
          <button type="button" className="button" disabled={busy} onClick={() => void set({ hours: null })}>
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
                  ? status.outdated
                    ? 'The macros on the printer are from an older Hush. The button updates them, which restarts its firmware.'
                    : `The clock Hush goes by on the printer: ${status.clock ?? 'not set yet'}.`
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

/** The hours in words, with the levels as the page names them. */
function Says({ schedule }: { schedule: NightSchedule }) {
  const [only] = schedule;
  const [span] = only?.spans ?? [];
  if (schedule.length === 1 && only?.days === null && only.spans.length === 1 && span) {
    const minutes = ((endOf(span.end) ?? 0) - (minuteOf(span.start) ?? 0) + 1440) % 1440 || 1440;
    const long = `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
    return (
      <p>
        From {span.start} to {span.end}, <strong>{long} every night</strong>, every print runs at {nightLevelWords(span.level)}. Outside those hours it runs as sliced.
      </p>
    );
  }
  return (
    <>
      <ul>
        {schedule.map((entry, i) => (
          <li key={i}>
            <strong>{dayWords(daysIn(schedule, entry)).replace(/^e/, 'E')}</strong>:{' '}
            {entry.spans.map((s) => `${s.start} to ${s.end} ${nightLevelName(s.level)}`).join(', ') || 'no night hours'}
          </li>
        ))}
      </ul>
      <p>Every print in those hours runs quiet, and as sliced outside them. A night belongs to the day it starts on. Where two overlap, the quieter level holds.</p>
    </>
  );
}

/** Night hours that live on the printer: every print in them runs quiet, whatever file it is. */
export function NightHoursCard() {
  const [schedule, setSchedule] = useState<NightSchedule>(FIRST_HOURS);
  const [own, setOwn] = useState<OwnLimits>(FIRST_OWN);
  const [lightOff, setLightOff] = useState(false);
  const problem = scheduleProblem(schedule);
  const wish: Wish = { hours: problem === null ? formatSchedule(schedule) : '', own: usesOwn(schedule) ? own : undefined, lightOff };
  const show = (status: NightStatus): void => {
    if (status.hours !== null) setSchedule(toPick(parseSchedule(status.hours)));
    if (status.own !== null) setOwn(status.own);
    setLightOff(status.lightOff);
  };
  return (
    <div className="night-hours">
      <NightPicker schedule={schedule} onChange={setSchedule} />
      {usesOwn(schedule) ? <OwnNumbers own={own} onChange={setOwn} /> : null}
      <Switch
        checked={lightOff}
        onChange={setLightOff}
        label="Chamber light off while a print runs quiet"
        description="It comes back on when the night hours end. The camera sees nothing in the dark: leave the light on if you make timelapses or want the printer to notice a failed print."
      />
      <div className="night-hours__says" role="status">
        {problem === null ? <Says schedule={schedule} /> : <p>{problem}</p>}
      </div>
      {LOCAL_MODE ? <OnThePrinter wish={wish} problem={problem} onLoaded={show} /> : <ByHand wish={wish} problem={problem} />}
    </div>
  );
}
