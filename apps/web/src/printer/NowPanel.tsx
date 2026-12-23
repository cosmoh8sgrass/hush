import { useEffect, useState, type ReactNode } from 'react';
import { printerNow, switchQuiet, type NightLevel, type PrintNow, type PrinterNow } from '@u1-hush/printer';
import { LevelMark } from '../components/icons';
import { formatDuration, formatNumber } from '../lib/format';
import { LEVEL_LOOK } from '../lib/levels';
import { LeftBehind } from './LeftBehind';
import { NIGHT_LEVELS, nightLevelName, nightLevelWords } from './nightLevels';
import { PrinterAddress } from './PrinterAddress';
import { useNow } from './useNow';
import { usePrinter } from './usePrinter';

const NO_PRINT: Record<Exclude<PrintNow['state'], 'printing' | 'paused'>, string> = {
  idle: 'Nothing is printing',
  busy: 'Busy with a routine of its own',
  complete: 'The last print is done',
  cancelled: 'The last print was cancelled',
  error: 'The last print stopped with an error',
};

function Print({ print }: { print: PrintNow }) {
  if (print.state !== 'printing' && print.state !== 'paused') return <p className="now__print">{NO_PRINT[print.state]}</p>;
  const layer = print.layer === null ? null : `Layer ${print.layer}${print.layers === null ? '' : ` of ${print.layers}`}`;
  const left = print.secondsLeft === null ? null : `about ${formatDuration(print.secondsLeft)} left at the pace so far`;
  return (
    <div className="now__print">
      <p>
        {print.state === 'paused' ? 'Paused: ' : 'Printing '}
        <strong>{print.file ?? 'a file'}</strong>
      </p>
      <progress value={print.progress} aria-label="How far the file is printed" />
      <p className="muted small">{[layer, left].filter(Boolean).join(', ')}</p>
      {print.unloads === 0 ? null : (
        <p className="muted small">
          When it ends the printer unloads {print.unloads === 1 ? 'the filament' : `${print.unloads} filaments`}: heating, the part fan at full speed and wiping moves that Hush does not
          slow down.
        </p>
      )}
    </div>
  );
}

function Fact({ name, value, more }: { name: string; value: ReactNode; more?: string | null }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        <strong className="mono">{value}</strong>
        {more ? <span className="muted small">{more}</span> : null}
      </dd>
    </div>
  );
}

function Facts({ now }: { now: PrinterNow }) {
  const { velocity, accel, asked } = now.limits;
  const wanted = (value: number | undefined, held: number, unit: string): string | null => (value !== undefined && value > held ? `the print asked for ${formatNumber(value)}\u00a0${unit}` : null);
  return (
    <dl className="now__facts">
      <Fact name="Top speed" value={`${formatNumber(velocity)} mm/s`} more={wanted(asked?.velocity, velocity, 'mm/s')} />
      <Fact name="Acceleration" value={`${formatNumber(accel)} mm/s²`} more={wanted(asked?.accel, accel, 'mm/s²')} />
      {now.chamber === null ? null : <Fact name="Chamber" value={`${Math.round(now.chamber)} °C`} />}
      {now.coverFan === null ? null : <Fact name="Top cover fan" value={now.coverFan > 0 ? `${Math.round(now.coverFan * 100)} %` : 'off'} />}
      {now.light === null ? null : <Fact name="Chamber light" value={now.light ? 'on' : 'off'} />}
    </dl>
  );
}

type Choice = NightLevel | 'off' | 'hour';

const TITLE = { on: 'Quiet mode is on', armed: 'Quiet mode is waiting', off: 'Quiet mode is off' } as const;

function Panel({ base }: { base: string }) {
  const { now, trouble, put } = useNow(base);
  const [sending, setSending] = useState<Choice | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  if (now === null) return <p className="muted">{trouble ?? 'Asking the printer.'}</p>;
  const { quiet, reason, print } = now;
  const current = quiet.mode === 'off' ? 'off' : quiet.level;
  const press = async (choice: Choice): Promise<void> => {
    if (sending !== null) return;
    setSending(choice);
    setFailed(null);
    try {
      put(await switchQuiet(base, choice === 'off' ? { on: false } : choice === 'hour' ? { on: true, minutes: 60 } : { on: true, level: choice }));
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    }
    setSending(null);
  };
  // Fewer bars are quieter. Own limits have no place on that scale, so they get the middle.
  const bars = quiet.mode === 'off' ? 3 : quiet.level === 'own' ? 2 : LEVEL_LOOK[quiet.level].bars;
  return (
    <div className={`now on-night now--${current}`}>
      <div className="now__head" role="status">
        <span className="now__mark">
          <LevelMark bars={bars} size={32} />
        </span>
        <div>
          <p className="now__title">
            {TITLE[quiet.mode]}
            {quiet.mode === 'off' ? '' : `, at ${nightLevelWords(quiet.level)}`}
          </p>
          <p>{quiet.installed ? reason : 'Hush is not on this printer yet. Set your night hours below and it goes there.'}</p>
        </div>
      </div>
      {quiet.installed ? (
        <div className="now__buttons" role="group" aria-label="Switch quiet mode" aria-busy={sending !== null}>
          {(['off', ...NIGHT_LEVELS.filter((level) => level !== 'own' || quiet.own !== null)] as const).map((choice) => (
            // Not `disabled`: that would take the keyboard's place on the page away.
            <button key={choice} type="button" className="button" aria-pressed={current === choice} aria-disabled={sending !== null} onClick={() => void press(choice)}>
              {choice === 'off' ? 'Off' : nightLevelName(choice)}
            </button>
          ))}
          <button type="button" className="button now__hour" aria-disabled={sending !== null} onClick={() => void press('hour')}>
            Quiet for the next hour
          </button>
        </div>
      ) : null}
      {failed === null ? null : (
        <p className="now__failed" role="alert">
          {failed}
        </p>
      )}
      <LeftBehind base={base} now={now} onChanged={() => void printerNow(base).then(put, () => undefined)} />
      <Print print={print} />
      <Facts now={now} />
      <p className="now__fresh">{trouble === null ? 'Read from the printer every 5 seconds while this page is in view.' : `${trouble} This is how it was before.`}</p>
    </div>
  );
}

/** Local mode: the printer as it is now, with quiet mode's switch. It never starts or stops a print. */
export function NowSection() {
  const { connection, arrive } = usePrinter();
  // Everything below is ready without a click. Later edits of the address wait for the button.
  useEffect(() => void arrive(), [arrive]);
  return (
    <div className="now-section">
      <PrinterAddress />
      {connection.status === 'ok' && connection.info.state === 'ready' ? <Panel key={connection.base} base={connection.base} /> : null}
    </div>
  );
}
