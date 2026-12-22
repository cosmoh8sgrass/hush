import { AB_LEAD_LAYERS, AB_MAX_BLOCK_SECONDS, AB_SHORTEST_BLOCK_SECONDS } from '@u1-hush/core';
import { useId } from 'react';
import { Notice } from '../../components/Notice';
import { Switch } from '../../components/Switch';
import { CloseIcon, LevelMark, PlusIcon } from '../../components/icons';
import type { FileInfo, LevelTable } from '../../engine';
import { formatBytes, formatClock, formatNumber, runtimeUtcOffset, toDateTimeInputValue } from '../../lib/format';
import { CAP_ROWS, formatCap, LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';
import { windowMinutes } from '../../lib/timeline';
import { Landscape } from '../../scene/Landscape';
import { DEFAULT_WINDOW, protectsSurface, timingOf, type FormState, type Timing } from './form';

/** Low hills, so the difference in height between the levels fills the picture. */
const CARD_LIE = { horizon: 0.86, front: 1.06, tall: [0.8, 1.1] } as const;

type Patch = (patch: Partial<FormState>) => void;

export interface LevelsState {
  table: LevelTable | null;
  error: string | null;
}

interface PlatePickerProps {
  info: FileInfo;
  value: 'all' | string;
  onChange: (value: 'all' | string) => void;
}

export function PlatePicker({ info, value, onChange }: PlatePickerProps) {
  const name = useId();
  return (
    <fieldset className="field-group">
      <legend>Which plate</legend>
      <div className="choice-list">
        <label className="choice">
          <input type="radio" name={name} checked={value === 'all'} onChange={() => onChange('all')} />
          <span>
            All {info.plates.length} plates
            <span className="choice__hint">One quiet file with every plate inside</span>
          </span>
        </label>
        {info.plates.map((plate) => (
          <label className="choice" key={plate.name}>
            <input type="radio" name={name} checked={value === plate.name} onChange={() => onChange(plate.name)} />
            <span>
              {plate.name}
              <span className="choice__hint">{formatBytes(plate.bytes)} of G-code</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function LevelPicker({ form, patch, levels }: { form: FormState; patch: Patch; levels: LevelsState }) {
  const name = useId();
  return (
    <fieldset className="field-group">
      <legend className="sr-only">How quiet</legend>
      <div className="level-cards">
        {QUIET_LEVELS.map((id) => {
          const look = LEVEL_LOOK[id];
          const policy = levels.table?.[id];
          return (
            <label key={id} className={`level-card level-card--${id}`}>
              <input
                className="sr-only"
                type="radio"
                name={name}
                value={id}
                checked={form.level === id}
                onChange={() => patch({ level: id })}
              />
              <span className="level-card__body">
                <span className="level-card__scene">
                  <Landscape level={id} sky="night" hills={4} lie={CARD_LIE} />
                </span>
                <span className="level-card__head">
                  <LevelMark bars={look.bars} />
                  <span className="level-card__name">{look.name}</span>
                  <span className="level-card__check" aria-hidden="true" />
                </span>
                {policy?.description ? <span className="level-card__summary">{policy.description}</span> : null}
                {policy && policy.travelSpeed !== null && policy.accel !== null ? (
                  <span className="level-card__caps">
                    Travel {formatNumber(policy.travelSpeed)} mm/s
                    <br />
                    Accel. {formatNumber(policy.accel)} mm/s²
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>

      <p className="muted small">The hills show one print's planned speeds at each level, on one scale.</p>

      <details className="disclosure">
        <summary>What each level caps</summary>
        {levels.table ? (
          <CapsTable table={levels.table} selected={form.level} />
        ) : levels.error ? (
          <Notice tone="warning" title="The level table is not available.">
            The engine reported: {levels.error}
          </Notice>
        ) : (
          <p className="muted">Loading the level table.</p>
        )}
      </details>
    </fieldset>
  );
}

function CapsTable({ table, selected }: { table: LevelTable; selected: string }) {
  return (
    <div className="table-scroll">
      <table className="data-table caps-table">
        <caption className="sr-only">Limits applied by each level, as the engine defines them</caption>
        <thead>
          <tr>
            <th scope="col">Limit</th>
            {QUIET_LEVELS.map((id) => (
              <th key={id} scope="col" className={`num${selected === id ? ' is-selected' : ''}`}>
                <span className={`legend__swatch level-fill--${id}`} aria-hidden="true" /> {LEVEL_LOOK[id].name}
                {selected === id ? <span className="sr-only"> (selected)</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CAP_ROWS.map((row) => (
            <tr key={row.key}>
              <th scope="row">
                {row.label}
                {row.unit ? <span className="unit"> {row.unit}</span> : null}
                <span className="caps-table__hint">{row.hint}</span>
              </th>
              {QUIET_LEVELS.map((id) => (
                <td key={id} className={`num${selected === id ? ' is-selected' : ''}`}>
                  {formatCap(table[id], row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        "As sliced" means Hush leaves that setting alone. Extrusion, temperatures and the shape of the part are never
        changed.
      </p>
    </div>
  );
}

export function WhenPicker({ form, patch, now }: { form: FormState; patch: Patch; now: number }) {
  const whenName = useId();
  const startName = useId();
  const ids = useId();
  // The engine ignores quiet hours and finish-by in A/B test mode; the controls say so instead of pretending.
  const abOn = form.abTest;

  const setWindow = (index: number, change: Partial<FormState['windows'][number]>): void => {
    patch({ windows: form.windows.map((w, i) => (i === index ? { ...w, ...change } : w)) });
  };

  return (
    <>
      <fieldset className="field-group">
        <legend>When to be quiet</legend>
        <div className="choice-list">
          <label className="choice">
            <input type="radio" name={whenName} checked={form.when === 'whole'} onChange={() => patch({ when: 'whole' })} />
            <span>
              The whole print
              <span className="choice__hint">Every layer is printed at the level you chose.</span>
            </span>
          </label>
          <label className="choice">
            <input type="radio" name={whenName} checked={form.when === 'hours'} onChange={() => patch({ when: 'hours' })} />
            <span>
              Only during quiet hours
              <span className="choice__hint">Layers outside these hours print exactly as sliced.</span>
            </span>
          </label>
        </div>

        {form.when === 'hours' ? (
          <div className="windows" aria-disabled={abOn}>
            {form.windows.map((window, i) => {
              const minutes = windowMinutes(window);
              return (
                <div className="window-row" key={i} role="group" aria-label={`Quiet window ${i + 1}`}>
                  <label className="field field--inline">
                    <span className="field__label">From</span>
                    <input
                      type="time"
                      value={window.start}
                      disabled={abOn}
                      onChange={(event) => setWindow(i, { start: event.target.value })}
                    />
                  </label>
                  <label className="field field--inline">
                    <span className="field__label">to</span>
                    <input
                      type="time"
                      value={window.end}
                      disabled={abOn}
                      onChange={(event) => setWindow(i, { end: event.target.value })}
                    />
                  </label>
                  <span className="window-row__length">
                    {minutes === null ? '' : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''} each day`}
                  </span>
                  {form.windows.length > 1 ? (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove quiet window ${i + 1}`}
                      disabled={abOn}
                      onClick={() => patch({ windows: form.windows.filter((_, j) => j !== i) })}
                    >
                      <CloseIcon size={18} />
                    </button>
                  ) : null}
                </div>
              );
            })}
            <button
              type="button"
              className="button button--quiet button--small"
              disabled={abOn || form.windows.length >= 4}
              onClick={() => patch({ windows: [...form.windows, { ...DEFAULT_WINDOW, start: '13:00', end: '15:00' }] })}
            >
              <PlusIcon size={16} /> Add another window
            </button>
          </div>
        ) : null}
        {abOn ? (
          <p className="muted small">
            A/B test mode is on. The print alternates between normal and quiet for its whole length, so this choice and
            the finish-by time are not used.
          </p>
        ) : null}
      </fieldset>

      <fieldset className="field-group">
        <legend>Print starts</legend>
        <div className="choice-list">
          <label className="choice">
            <input type="radio" name={startName} checked={form.startMode === 'now'} onChange={() => patch({ startMode: 'now' })} />
            <span>
              Now
              <span className="choice__hint">Your clock reads {formatClock(now, runtimeUtcOffset(now))}.</span>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name={startName}
              checked={form.startMode === 'at'}
              onChange={() => patch({ startMode: 'at', startValue: form.startValue || toDateTimeInputValue(now) })}
            />
            <span>At a set time</span>
          </label>
        </div>
        {form.startMode === 'at' ? (
          <label className="field">
            <span className="field__label">Start date and time</span>
            <input
              type="datetime-local"
              value={form.startValue}
              onChange={(event) => patch({ startValue: event.target.value })}
            />
          </label>
        ) : null}
        <p className="muted small">
          Quiet hours and the finish time are worked out from this start. Start the print close to it, or run the file
          through Hush again.
        </p>
      </fieldset>

      <fieldset className="field-group">
        <legend>Must finish by</legend>
        <Switch
          checked={form.finishByOn && !abOn}
          disabled={abOn}
          onChange={(checked) =>
            patch({
              finishByOn: checked,
              finishByValue: form.finishByValue || toDateTimeInputValue(now + 12 * 3600_000),
            })
          }
          label="Set a latest finish time"
          description="Hush then uses the quietest level that still finishes in time, and tells you if none does."
        >
          {form.finishByOn && !abOn ? (
            <label className="field">
              <span className="field__label" id={`${ids}-finish`}>
                Finish by
              </span>
              <input
                type="datetime-local"
                aria-labelledby={`${ids}-finish`}
                value={form.finishByValue}
                onChange={(event) => patch({ finishByValue: event.target.value })}
              />
            </label>
          ) : null}
        </Switch>
      </fieldset>
    </>
  );
}

/** Why "Protect surface finish" starts on or off for each way of timing the print. One sentence each. */
const PROTECT_DEFAULT: Record<Timing, string> = {
  whole: 'Off to start with for a whole print: every layer is slowed the same way, so there is no change part-way up to hide.',
  hours: 'On to start with for quiet hours: a slowed outer wall next to an untouched one can show as a change in sheen.',
  ab: 'Off to start with in A/B test mode: the test should hear every move the level can slow.',
};

// Uneven on purpose: the meter lines a recording up with the plan by the pattern of block
// lengths, and blocks of one length would fit just as well one block late.
const AB_DESCRIPTION = `The first ${AB_LEAD_LAYERS} layers print as sliced. After that the print alternates between normal and the quiet level in blocks of about ${Math.round(AB_SHORTEST_BLOCK_SECONDS / 60)} to ${AB_MAX_BLOCK_SECONDS / 60} minutes, so one print compares the two. Use a print you do not mind looking uneven.`;

export function Extras({ form, patch, levels }: { form: FormState; patch: Patch; levels: LevelsState }) {
  const policy = levels.table?.[form.level];
  const levelHasFanCap = policy ? policy.auxFanMax !== null : true;
  const fanText = !policy
    ? 'Caps the cavity fan at the limit set by the level.'
    : policy.auxFanMax === null
      ? `${LEVEL_LOOK[form.level].name} leaves the auxiliary fan as sliced, so this has no effect at this level.`
      : policy.auxFanMax <= 0
        ? `${LEVEL_LOOK[form.level].name} switches the cavity fan off where the filament allows it.`
        : `${LEVEL_LOOK[form.level].name} caps the cavity fan at ${Math.round(policy.auxFanMax * 100)} %.`;

  return (
    <fieldset className="field-group">
      <legend className="sr-only">Extras</legend>
      <div className="switch-list">
        <Switch
          checked={protectsSurface(form)}
          onChange={(checked) => patch({ protectSurface: checked })}
          label="Protect surface finish"
          description={`Outer walls keep their sliced speed and acceleration, so they stay as loud as sliced. ${PROTECT_DEFAULT[timingOf(form)]}`}
        />
        <Switch
          checked={form.limitAuxFan && levelHasFanCap}
          disabled={!levelHasFanCap}
          onChange={(checked) => patch({ limitAuxFan: checked })}
          label="Limit the auxiliary fan"
          description={policy?.partFanMax === null ? `${fanText} The part-cooling fan is left as sliced.` : fanText}
        />
        <Switch
          checked={form.abTest}
          onChange={(checked) => patch({ abTest: checked })}
          label="A/B test mode (for measuring with the noise meter)"
          description={AB_DESCRIPTION}
        />
      </div>
    </fieldset>
  );
}
