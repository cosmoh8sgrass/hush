import { calmerPrint, comparedNotes, comparedRows, FAST_SPEED, JOLT_NOTE, settingsThatDiffer, type SettingChange } from '@u1-hush/core';
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { REPO_URL } from '../components/Chrome';
import { ArrowRightIcon, UploadIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { PageTop } from '../components/PageTop';
import { isCancelled } from '../engine';
import type { PlateProfile } from '../engine/profile';
import { formatBytes } from '../lib/format';
import { useDroppedFiles } from '../lib/hooks';
import { PATHS } from '../lib/route';
import { PrintPicture } from '../player/PrintPicture';
import { acceptsFileName } from './tool/form';
import { fetchSample, SLICED_TWICE } from './tool/samples';
import { EveryFigure, PairBars, Swatch, unbroken } from './two/Figures';
import { keepPicks, keptPicks, namesOf, plateName, withFiles, type Pick, type Picks } from './two/picks';
import { useProfile, type Planning } from './two/useProfile';
import '../styles/tool.css';
import '../styles/two.css';

const NOISE = ['jolts', `above/${FAST_SPEED}`, 'hops', 'tool-changes'];
const COST = ['time', 'filament'];
/** More than these are behind a click: another profile changes a hundred of them. */
const SETTINGS_SHOWN = 8;

export function TwoFilesPage() {
  const [picks, setPicks] = useState<Picks>(keptPicks);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const first = useProfile(picks[0]);
  const second = useProfile(picks[1]);
  useEffect(() => keepPicks(picks), [picks]);

  const put = (side: number, pick: Pick | null): void => setPicks((now) => (side === 0 ? [pick, now[1]] : [now[0], pick]));
  const take = useCallback((files: File[]) => {
    const accepted = files.filter((file) => acceptsFileName(file.name));
    const refused = files.find((file) => !accepted.includes(file));
    setProblem(
      refused && accepted.length < 2
        ? `"${refused.name}" is not a sliced file. Hush reads .gcode and .gcode.3mf files.`
        : accepted.length > 2
          ? `Two at a time: this compares ${(accepted[0] as File).name} and ${(accepted[1] as File).name}.`
          : null,
    );
    setPicks((now) => withFiles(now, accepted));
  }, []);
  const dragging = useDroppedFiles(true, take);

  const leaving = useRef(new AbortController());
  useEffect(() => {
    leaving.current = new AbortController();
    return () => leaving.current.abort();
  }, []);
  const trySample = (): void => {
    setLoading(true);
    setProblem(null);
    Promise.all(SLICED_TWICE.map((sample) => fetchSample(sample, leaving.current.signal)))
      .then(take, (error: unknown) => {
        if (!leaving.current.signal.aborted && !isCancelled(error)) setProblem(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setLoading(false));
  };

  const choose = useRef<HTMLButtonElement | null>(null);
  const remove = (side: number): void => {
    // The button that had the focus is gone with its file.
    flushSync(() => put(side, null));
    choose.current?.focus();
  };

  const pair = picks[0] && picks[1] ? ([picks[0], picks[1]] as const) : null;
  const names = pair ? namesOf(pair, [first, second].map(({ plates, planned }) => (plates.length > 1 && planned ? plateName(planned.plate) : null)) as [string | null, string | null]) : null;
  const both = pair && first.planned && second.planned ? ([first.planned, second.planned] as const) : null;
  const calmer = useMemo(() => (both && names ? calmerPrint(names, [both[0].profile, both[1].profile]) : null), [names?.[0], names?.[1], both?.[0], both?.[1]]);
  const failed = first.failed ?? second.failed;

  return (
    <>
      <PageTop
        title="Compare two files"
        lede={
          <span role="status" className={both ? 'two__verdict' : undefined}>
            {both
              ? unbroken(calmer?.words ?? 'No difference worth choosing by: both are about equally calm.')
              : pair && !failed
                ? 'Planning both prints, move by move.'
                : 'One model sliced two ways, or two models. See which print is calmer, and what that costs you. Your files never leave this browser.'}
          </span>
        }
      >
        <div className="two__files">
          {picks.map((pick, side) =>
            pick ? (
              <FileSlot
                key={side}
                side={side}
                pick={pick}
                planning={side === 0 ? first : second}
                onPlate={(plate) => put(side, { ...pick, plate })}
                onRemove={() => remove(side)}
              />
            ) : null,
          )}
          {pair ? null : <Drop one={picks[0] !== null || picks[1] !== null} dragging={dragging} choose={choose} onFiles={take} />}
          {picks[0] === null && picks[1] === null ? (
            <button type="button" className="sample-button" disabled={loading} onClick={trySample}>
              <span className="sample-button__name">{loading ? 'Loading the samples' : 'No files to hand? Try one box, sliced twice'}</span>
              <span className="sample-button__detail">As the slicer sets it, and with two settings changed</span>
            </button>
          ) : null}
          {problem ? <Notice tone={problem.startsWith('Two') ? 'info' : 'error'}>{problem}</Notice> : null}
        </div>
      </PageTop>

      {both && names ? <Result names={names} both={both} /> : <WhatItCounts />}
    </>
  );
}

function Drop({ one, dragging, choose, onFiles }: { one: boolean; dragging: boolean; choose: Ref<HTMLButtonElement>; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <div className={`dropzone${dragging ? ' dropzone--over' : ''}`}>
      <UploadIcon size={28} className="dropzone__icon" />
      <p className="dropzone__title">{one ? 'Now the other one' : 'Drop two sliced files here'}</p>
      <p className="dropzone__hint">
        <code>.gcode</code> or <code>.gcode.3mf</code>, as sliced or made quiet by Hush
      </p>
      <div className="dropzone__actions">
        <button ref={choose} type="button" className="button button--light button--large" onClick={() => input.current?.click()}>
          {one ? 'Choose the other file' : 'Choose files'}
        </button>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".gcode,.3mf"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Cleared so that picking the same file again still fires a change.
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}

interface FileSlotProps {
  side: number;
  pick: Pick;
  planning: Planning;
  onPlate: (plate: string) => void;
  onRemove: () => void;
}

function FileSlot({ side, pick, planning, onPlate, onRemove }: FileSlotProps) {
  const { plates, planned, failed, progress } = planning;
  const percent = Math.round(progress * 100);
  const which = side === 0 ? 'First file' : 'Second file';
  return (
    <section className="two__slot" aria-label={which}>
      <span className="two__picture">{planned ? <PrintPicture shape={planned.shape} size={72} /> : null}</span>
      <div className="two__name">
        <p>
          <Swatch side={side} /> {which}
        </p>
        <p className="file-card__name">{pick.file.name}</p>
        <p className="file-card__meta">{formatBytes(pick.file.size)}</p>
        {plates.length > 1 ? (
          <label className="two__plate">
            Plate{' '}
            <select value={planned?.plate ?? pick.plate ?? plates[0]} onChange={(event) => onPlate(event.currentTarget.value)}>
              {plates.map((plate) => (
                <option key={plate} value={plate}>
                  {plateName(plate)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <button type="button" className="button button--glass button--small" onClick={onRemove}>
        Another<span className="sr-only"> file in place of {pick.file.name}</span>
      </button>
      {failed ? (
        <Notice tone="error">{failed}</Notice>
      ) : planned ? null : (
        <div className="progress" role="progressbar" aria-label={`Planning ${pick.file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className="progress__fill" style={{ width: `${percent}%` }} />
        </div>
      )}
    </section>
  );
}

function Result({ names, both }: { names: readonly [string, string]; both: readonly [PlateProfile, PlateProfile] }) {
  const { rows, notes, settings } = useMemo(() => {
    const profiles = [both[0].profile, both[1].profile] as const;
    return { rows: comparedRows(profiles), notes: comparedNotes(names, profiles), settings: settingsThatDiffer(both[0].settings, both[1].settings) };
  }, [names[0], names[1], both[0], both[1]]);
  const pick = (ids: readonly string[]) => ids.flatMap((id) => rows.find((row) => row.id === id) ?? []);
  const sources = rows.filter(({ id }) => id.startsWith('jolts/'));
  return (
    <section className="band two" aria-labelledby="two-title">
      <div className="wrap">
        <h2 id="two-title">Side by side</h2>
        <ul className="legend two__legend">
          {names.map((name, side) => (
            <li key={side}>
              <Swatch side={side} /> {name}
            </li>
          ))}
        </ul>
        {notes.length > 0 ? (
          <Notice tone="info">
            {notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </Notice>
        ) : null}
        <div className="two__main">
          <section aria-labelledby="two-noise">
            <h3 id="two-noise">What you hear</h3>
            <PairBars title="What you hear" names={names} rows={pick(NOISE)} />
          </section>
          <section aria-labelledby="two-cost">
            <h3 id="two-cost">What it costs</h3>
            <PairBars title="What it costs" names={names} rows={pick(COST)} />
          </section>
        </div>
        <p className="muted small two__explain">{JOLT_NOTE} All of it is worked out from the planned moves. It is not a measurement of noise.</p>

        <div className="result__columns">
          {sources.length > 0 ? (
            <section className="panel" aria-labelledby="two-from">
              <h3 id="two-from">Where the jolts come from</h3>
              <PairBars title="Where the jolts come from" names={names} rows={sources} shared />
            </section>
          ) : null}
          <Settings changes={settings} stated={Object.keys(both[0].settings).length > 0 && Object.keys(both[1].settings).length > 0} />
        </div>

        <details className="disclosure">
          <summary>Every figure, as hush compare prints them</summary>
          <div className="print-panel">
            <EveryFigure names={names} rows={rows} />
          </div>
        </details>
        <p>
          <a className="more" href={`#${PATHS.quiet}`}>
            Make one of them quieter still <ArrowRightIcon size={16} />
          </a>
        </p>
      </div>
    </section>
  );
}

function Settings({ changes, stated }: { changes: readonly SettingChange[]; stated: boolean }) {
  const list = (some: readonly SettingChange[]) => (
    <dl className="two__settings">
      {some.map(({ name, values }) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            {values.map((value, side) => (
              <span key={side}>
                <Swatch side={side} /> {value === '' ? 'nothing' : value}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
  return (
    <section className="panel" aria-labelledby="two-settings">
      <h3 id="two-settings">What was set differently</h3>
      {!stated ? (
        <p>A file here does not say how it was sliced.</p>
      ) : changes.length === 0 ? (
        <p>Nothing: both files name the same slicer settings.</p>
      ) : (
        <>
          <p className="muted small">The slicer settings the two files do not share, as they name them.</p>
          {list(changes.slice(0, SETTINGS_SHOWN))}
          {changes.length > SETTINGS_SHOWN ? (
            <details className="two__more">
              <summary>{changes.length - SETTINGS_SHOWN} more</summary>
              {list(changes.slice(SETTINGS_SHOWN))}
            </details>
          ) : null}
        </>
      )}
      <p className="muted small">
        <a href={`${REPO_URL}/blob/main/docs/SLICE-QUIETER.md`} rel="noreferrer">
          Which settings make a print quieter
        </a>
      </p>
    </section>
  );
}

/** What stands here before there are two files. */
function WhatItCounts() {
  return (
    <section className="band" aria-labelledby="two-counts">
      <div className="wrap">
        <div className="section-head">
          <h2 id="two-counts">What it looks at</h2>
          <p>Hush plans both prints the way the printer's firmware does, and counts what a neighbour could hear.</p>
        </div>
        <dl className="open-ends">
          <div>
            <dt>Jolts, and what makes them</dt>
            <dd>Hard starts and stops of the head: walls, infill, travel or tool changes.</dd>
          </div>
          <div>
            <dt>Time at high speed</dt>
            <dd>Seconds above {FAST_SPEED} mm/s, where the Night level holds a travel back.</dd>
          </div>
          <div>
            <dt>Hops of the bed, tool changes</dt>
            <dd>How often the bed drops and comes back, and how often a toolhead goes to its dock.</dd>
          </div>
          <div>
            <dt>What it costs</dt>
            <dd>The time of the whole print, and the filament if the slicer wrote it down.</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
