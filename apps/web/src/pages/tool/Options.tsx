import { AB_LEAD_LAYERS, AB_MAX_BLOCK_SECONDS, AB_SHORTEST_BLOCK_SECONDS, LEVELS } from '@u1-hush/core';
import { useId } from 'react';
import { Switch } from '../../components/Switch';
import { LevelMark } from '../../components/icons';
import type { QuietLevelId } from '../../engine';
import { formatNumber, toDateTimeInputValue } from '../../lib/format';
import { CAP_ROWS, formatCap, LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';
import { Landscape } from '../../scene/Landscape';
import { protectsSurface, timingOf, type FormState, type Timing } from './form';

/** Low hills, so the difference in height between the levels fills the picture. */
const CARD_LIE = { horizon: 0.86, front: 1.06, tall: [0.8, 1.1] } as const;

export type Patch = (patch: Partial<FormState>) => void;

/** What a level does to this print: "+11 min", and when it is done. */
export interface LevelCost {
  added: string;
  finish: string;
}

interface LevelPickerProps {
  level: QuietLevelId;
  patch: Patch;
  /** Null before a file is open. A level that is still being worked out has no entry. */
  costs: Partial<Record<QuietLevelId, LevelCost>> | null;
}

export function LevelPicker({ level, patch, costs }: LevelPickerProps) {
  const name = useId();
  return (
    <fieldset className="field-group">
      <legend className="sr-only">How quiet</legend>
      <div className="level-cards">
        {QUIET_LEVELS.map((id) => {
          const look = LEVEL_LOOK[id];
          const policy = LEVELS[id];
          const cost = costs?.[id];
          return (
            <label key={id} className={`level-card level-card--${id}`}>
              <input
                className="sr-only"
                type="radio"
                name={name}
                value={id}
                checked={level === id}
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
                {costs ? (
                  <span className="level-card__cost">
                    {cost ? (
                      <>
                        <strong>{cost.added}</strong> done {cost.finish}
                      </>
                    ) : (
                      <span className="level-card__waiting">Working it out</span>
                    )}
                  </span>
                ) : null}
                <span className="level-card__summary">{policy.description}</span>
                {policy.travelSpeed !== null && policy.accel !== null ? (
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
        <CapsTable selected={level} />
      </details>
    </fieldset>
  );
}

function CapsTable({ selected }: { selected: QuietLevelId }) {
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
                  {formatCap(LEVELS[id], row)}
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

/** Why "Protect surface finish" starts on or off for each way of timing the print. One sentence each. */
const PROTECT_DEFAULT: Record<Timing, string> = {
  whole: 'Off to start with for a whole print: every layer is slowed the same way, so there is no change part-way up to hide.',
  hours: 'On to start with for quiet hours: a slowed outer wall next to an untouched one can show as a change in sheen.',
  ab: 'Off to start with in A/B test mode: the test should hear every move the level can slow.',
};

// Uneven on purpose: the meter lines a recording up with the plan by the pattern of block
// lengths, and blocks of one length would fit just as well one block late.
const AB_DESCRIPTION = `The first ${AB_LEAD_LAYERS} layers print as sliced. After that the print alternates between normal and the quiet level in blocks of about ${Math.round(AB_SHORTEST_BLOCK_SECONDS / 60)} to ${AB_MAX_BLOCK_SECONDS / 60} minutes, so one print compares the two. Use a print you do not mind looking uneven.`;

function fanText(level: QuietLevelId): string {
  const { auxFanMax, partFanMax } = LEVELS[level];
  const name = LEVEL_LOOK[level].name;
  if (auxFanMax === null) return `${name} leaves the auxiliary fan as sliced, so this has no effect at this level.`;
  const what = auxFanMax <= 0 ? `${name} switches the cavity fan off where the filament allows it.` : `${name} caps the cavity fan at ${Math.round(auxFanMax * 100)} %.`;
  return partFanMax === null ? `${what} The part-cooling fan is left as sliced.` : what;
}

function coverText(level: QuietLevelId): string {
  const { coverFanMax } = LEVELS[level];
  const name = LEVEL_LOOK[level].name;
  if (coverFanMax === null) return `${name} leaves it as sliced, so this has no effect at this level.`;
  const what = coverFanMax <= 0 ? 'off' : `at ${Math.round(coverFanMax * 100)} %`;
  return `With the top cover fitted: its fan starts ${what} instead of the 60 % every Snapmaker profile asks for. The printer still turns it up by itself when the chamber gets warm.`;
}

export function Extras({ form, patch, now }: { form: FormState; patch: Patch; now: number }) {
  const hasFanCap = LEVELS[form.level].auxFanMax !== null;
  const hasCoverCap = LEVELS[form.level].coverFanMax !== null;
  const finishBy = form.finishByOn && !form.abTest;
  return (
    <fieldset className="field-group">
      <legend className="sr-only">Extras</legend>
      <div className="extras">
        <Switch
          checked={finishBy}
          disabled={form.abTest}
          onChange={(checked) => patch({ finishByOn: checked, finishByValue: form.finishByValue || toDateTimeInputValue(now + 12 * 3600_000) })}
          label="Must finish by a set time"
          description="Hush then uses the quietest level that still finishes in time, and tells you if none does. You can drag the time on the clock too."
        >
          {finishBy ? (
            <label className="field">
              <span className="field__label">Finish by</span>
              <input type="datetime-local" value={form.finishByValue} onChange={(event) => patch({ finishByValue: event.target.value })} />
            </label>
          ) : null}
        </Switch>
        <Switch
          checked={protectsSurface(form)}
          onChange={(checked) => patch({ protectSurface: checked })}
          label="Protect surface finish"
          description={`Outer walls keep their sliced speed and acceleration, so they stay as loud as sliced. ${PROTECT_DEFAULT[timingOf(form)]}`}
        />
        <Switch
          checked={form.limitAuxFan && hasFanCap}
          disabled={!hasFanCap}
          onChange={(checked) => patch({ limitAuxFan: checked })}
          label="Limit the auxiliary fan"
          description={fanText(form.level)}
        />
        <Switch
          checked={form.limitCoverFan && hasCoverCap}
          disabled={!hasCoverCap}
          onChange={(checked) => patch({ limitCoverFan: checked })}
          label="Quiet the top cover's fan"
          description={coverText(form.level)}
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
