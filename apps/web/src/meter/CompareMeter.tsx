import { useEffect, useRef, useState } from 'react';
import { leq, type MeterSession, type Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { CheckIcon, MicIcon, UploadIcon } from '../components/icons';
import { formatDuration, formatElapsed } from '../lib/format';
import { describeMicrophoneError, type MicInput } from './audio';
import { LevelMeter, ResultView } from './components';
import { readRecordingFile, RECORDING_FILES } from './files';
import type { KeepAs } from './Keep';
import { useLive } from './live';
import { compareOutcome, type Outcome } from './outcome';
import { newId } from './store';

type SlotName = 'normal' | 'quiet' | 'room';

interface Filled {
  recording: Recording;
  /** File name, when it was loaded instead of recorded. */
  fileName: string | null;
}

/** Long enough for a steady room level, short enough that nobody gives up. */
const ROOM_SECONDS = 20;
/** The first frames after the microphone opens can hold a click from the hardware. */
const ROOM_SKIP_SECONDS = 1;

const SLOTS: { name: SlotName; title: string; text: string }[] = [
  { name: 'normal', title: 'Normal print', text: 'Record a few minutes or more of a print in normal mode.' },
  { name: 'quiet', title: 'Quiet print', text: 'Record the same kind of print in quiet mode, from the same spot, with the same phone.' },
  {
    name: 'room',
    title: 'The room, printer idle (optional)',
    text: `${ROOM_SECONDS} seconds with the printer idle. Without it the meter cannot rule out that the room itself changed between the two prints.`,
  },
];

function roomLevel(recording: Recording): number | null {
  const skip = Math.round(ROOM_SKIP_SECONDS / recording.frameSeconds);
  const db = leq(recording.levels.subarray(Math.min(skip, recording.levels.length)));
  return db === db ? db : null;
}

export function CompareMeter({ mic, onBusy }: { mic: MicInput; onBusy: (busy: boolean) => void }) {
  const [slots, setSlots] = useState<Record<SlotName, Filled | null>>({ normal: null, quiet: null, room: null });
  const [active, setActive] = useState<{ slot: SlotName; session: MeterSession } | null>(null);
  const [starting, setStarting] = useState<SlotName | null>(null);
  const [wakeLock, setWakeLock] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [keep, setKeep] = useState<KeepAs | null>(null);
  const live = useLive(active?.session ?? null);
  const stopping = useRef(false);

  const listening = active !== null;
  useEffect(() => {
    onBusy(listening);
    return () => onBusy(false);
  }, [listening, onBusy]);

  const running = useRef<MeterSession | null>(null);
  running.current = active?.session ?? null;
  // Leaving the page part-way must not leave a microphone open behind it.
  useEffect(
    () => () => {
      if (running.current?.state === 'running') void running.current.stop().catch(() => undefined);
      mic.close();
    },
    [mic],
  );

  const record = async (slot: SlotName): Promise<void> => {
    setError(null);
    try {
      mic.wake();
      setStarting(slot);
      await mic.open();
      const session = mic.session(null);
      await session.start();
      stopping.current = false;
      setActive({ slot, session });
      setWakeLock(await session.requestWakeLock());
    } catch (e) {
      mic.close();
      setError(describeMicrophoneError(e));
    } finally {
      setStarting(null);
    }
  };

  const stop = async (): Promise<void> => {
    if (!active || stopping.current) return;
    stopping.current = true;
    try {
      const recording = await active.session.stop();
      setSlots((s) => ({ ...s, [active.slot]: { recording, fileName: null } }));
    } catch (e) {
      setError(describeMicrophoneError(e));
    }
    mic.close();
    setActive(null);
  };

  useEffect(() => {
    if (active?.slot === 'room' && live.elapsedSeconds >= ROOM_SECONDS) void stop();
  });

  const load = async (slot: SlotName, file: File | undefined): Promise<void> => {
    if (!file) return;
    setError(null);
    try {
      const recording = await readRecordingFile(file);
      setSlots((s) => ({ ...s, [slot]: { recording, fileName: file.name } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const compare = (): void => {
    if (!slots.normal || !slots.quiet) return;
    const room = slots.room ? roomLevel(slots.room.recording) : null;
    setOutcome(compareOutcome(slots.normal.recording, slots.quiet.recording, room));
    setKeep({ id: newId('two', Date.now()), kind: 'two', roomDb: room });
  };

  const again = (): void => {
    setOutcome(null);
    setSlots({ normal: null, quiet: null, room: null });
  };

  if (outcome) {
    return (
      <section className="panel hm-panel">
        <h2>Result: two prints compared</h2>
        <ResultView outcome={outcome} keep={keep} fileLabels={['normal', 'quiet']} onAgain={again} />
      </section>
    );
  }

  return (
    <section className="panel hm-panel">
      <h2>Compare two prints</h2>
      <p>
        For owners who switch modes on the printer, for example with <code>HUSH LEVEL=night</code>. Record one print in normal mode
        and one in quiet mode, with the same phone in the same spot, as close in time as you can. Put the phone in place as for an A/B
        test: about 1 m away, off the printer's table, screen on.
      </p>
      <ol className="hm-slots">
        {SLOTS.map(({ name, title, text }, i) => {
          const filled = slots[name];
          const recordingHere = active?.slot === name;
          return (
            <li key={name} className="hm-slot">
              <h3>
                {i + 1}. {title}
              </h3>
              {recordingHere ? (
                <div className="hm-live">
                  <LevelMeter db={live.db} clipping={live.lastClipSeconds !== null && live.elapsedSeconds - live.lastClipSeconds < 10} />
                  <p className="mono">
                    {formatElapsed(live.elapsedSeconds)}
                    {name === 'room' ? ` of ${formatElapsed(ROOM_SECONDS)}` : ''}
                  </p>
                  {wakeLock === false ? <p className="small muted">This browser does not keep the screen on. Keep it on yourself.</p> : null}
                  {live.gaps.length > 0 ? (
                    <Notice tone="warning" live>
                      The phone stopped listening for {formatDuration(live.gaps.reduce((t, g) => t + g.seconds, 0))}. Keep the screen on and this
                      page open.
                    </Notice>
                  ) : null}
                  {live.warnings.map((m) => (
                    <Notice key={m} tone="warning" live>
                      {m}
                    </Notice>
                  ))}
                  {name === 'room' ? null : (
                    <button type="button" className="button button--primary button--large hm-wide" onClick={() => void stop()}>
                      Stop
                    </button>
                  )}
                </div>
              ) : filled ? (
                <div className="hm-slot__filled">
                  <p>
                    <CheckIcon size={18} /> {filled.fileName ? `Loaded ${filled.fileName}, ` : 'Recorded '}
                    {formatDuration(filled.recording.durationSeconds)}
                    {name === 'room' && roomLevel(filled.recording) !== null ? `, ${roomLevel(filled.recording)!.toFixed(1)} dBFS(A)` : ''}
                  </p>
                  <button type="button" className="button button--small" onClick={() => setSlots((s) => ({ ...s, [name]: null }))}>
                    Clear
                  </button>
                </div>
              ) : (
                <>
                  <p className="small muted">{text}</p>
                  <div className="hm-actions">
                    <button
                      type="button"
                      className="button button--large"
                      disabled={active !== null || starting !== null}
                      onClick={() => void record(name)}
                    >
                      <MicIcon size={18} /> {starting === name ? 'Starting' : name === 'room' ? `Record ${ROOM_SECONDS} s` : 'Record'}
                    </button>
                    {name === 'room' ? null : (
                      <label className="button button--large button--quiet hm-file">
                        <UploadIcon size={18} /> Open a saved file
                        <input type="file" accept={RECORDING_FILES} className="sr-only" onChange={(e) => void load(name, e.currentTarget.files?.[0])} />
                      </label>
                    )}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <button type="button" className="button button--primary button--large hm-wide" disabled={!slots.normal || !slots.quiet || active !== null} onClick={compare}>
        Compare
      </button>
    </section>
  );
}
