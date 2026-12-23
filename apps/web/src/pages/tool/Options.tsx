import { JOLT_NOTE, AB_LEAD_LAYERS, AB_MAX_BLOCK_SECONDS, AB_SHORTEST_BLOCK_SECONDS, LEVELS, OWN_LIMITS, type JoltCount } from '@u1-hush/core';
import { useCallback, useId } from 'react';
import { Switch } from '../../components/Switch';
import { LevelMark, SlidersIcon } from '../../components/icons';
import type { QuietPolicy } from '@u1-hush/core';
import type { QuietLevelId } from '../../engine';
import { formatDuration, formatNumber, toDateTimeInputValue } from '../../lib/format';
import { CAP_ROWS, formatCap, LEVEL_LOOK, limitsLine, QUIET_LEVELS } from '../../lib/levels';
import { Landscape } from '../../scene/Landscape';
import { levelOf, protectsSurface, timingOf, type FormState, type LevelPick, type Timing } from './form';
import { OwnLimits } from './OwnLimits';

/** Low hills, so the difference in height between the levels fills the picture. */
const CARD_LIE = { horizon: 0.86, front: 1.06, tall: [0.8, 1.1] } as const;

export type Patch = (patch: Partial<FormState>) => void;

/** What a level does to this print: "+11 min", when it is done, and the jolts that are left. */
export interface LevelCost {
  added: string;
  finish: string;
  jolts: JoltCount | null;
}

export type LevelCosts = Partial<Record<LevelPick, LevelCost>>;

interface LevelPickerProps {
  form: Pick<FormState, 'level' | 'own'>;
  patch: Patch;
  /** Null before a file is open. A level that is still being worked out has no entry. */
  costs: LevelCosts | null;
}

export function LevelPicker({ form, patch, costs }: LevelPickerProps) {
  const { level, own } = form;
  const name = useId();
  const onOwn = useCallback((changed: FormState['own']) => patch({ own: changed }), [patch]);
  // The sliders start at the level the owner was on, until one has been moved.
  const pickOwn = (): void =>
    patch({ level: OWN_LIMITS, own: level !== OWN_LIMITS && Object.keys(own.changes).length === 0 ? { base: level, changes: {} } : own });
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
                {costs ? <Cost cost={cost} /> : null}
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
        <label className="level-card level-card--own">
          <input className="sr-only" type="radio" name={name} value={OWN_LIMITS} checked={level === OWN_LIMITS} onChange={pickOwn} />
          <span className="level-card__body">
            <span className="level-card__head">
              <SlidersIcon size={20} />
              <span className="level-card__name">Own limits</span>
              <span className="level-card__check" aria-hidden="true" />
            </span>
            {costs && level === OWN_LIMITS ? <Cost cost={costs[OWN_LIMITS]} /> : null}
            <span className="level-card__summary">
              {level === OWN_LIMITS ? capital(limitsLine(levelOf(form) as QuietPolicy)) + '.' : 'Set speeds, acceleration and fans yourself.'}
            </span>
          </span>
        </label>
      </div>
      {level === OWN_LIMITS ? <OwnLimits own={own} onChange={onOwn} /> : null}

      <p className="muted small">
        {costs ? `${JOLT_NOTE} ` : ''}The hills show one print's planned speeds at each level, on one scale.
      </p>

      <details className="disclosure">
        <summary>What each level caps</summary>
        <CapsTable selected={level} />
      </details>
    </fieldset>
  );
}

function Cost({ cost }: { cost: LevelCost | undefined }) {
  return (
    <span className="level-card__cost">
      {cost ? (
        <>
          <strong>{cost.added}</strong> done {cost.finish}
          {cost.jolts && cost.jolts.before > 0 ? (
            <span className="level-card__jolts">
              {formatNumber(cost.jolts.before)} jolts <span aria-hidden="true">→</span>
              <span className="sr-only">become</span> <b>{formatNumber(cost.jolts.after)}</b>
            </span>
          ) : null}
        </>
      ) : (
        <span className="level-card__waiting">Working it out</span>
      )}
    </span>
  );
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function CapsTable({ selected }: { selected: LevelPick }) {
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

const AB_ALL_DESCRIPTION = 'The quiet blocks take turns at Evening, Night and Silent, and the meter says which level is enough for you. Best with a print of 40 minutes or more: each level needs blocks of its own.';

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

/** Minutes. */
const TIME_BUDGETS = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360] as const;

export function Extras({ form, patch, now }: { form: FormState; patch: Patch; now: number }) {
  const { level } = form;
  const limit = form.abTest ? 'none' : form.timeLimit;
  const name = useId();
  const limitTo = (timeLimit: FormState['timeLimit']): void => patch({ timeLimit, finishByValue: form.finishByValue || toDateTimeInputValue(now + 12 * 3600_000) });
  return (
    <fieldset className="field-group">
      <legend className="sr-only">Extras</legend>
      <div className="extras">
        <Switch
          checked={limit !== 'none'}
          disabled={form.abTest}
          onChange={(checked) => limitTo(checked ? 'finishBy' : 'none')}
          label="Keep to a time"
          description="When the level you picked would take too long, Hush raises its limits, just enough to be in time and no more."
        >
          {limit !== 'none' ? (
            <div className="time-limit">
              <fieldset className="segments">
                <legend className="sr-only">Which time</legend>
                {(['finishBy', 'addAtMost'] as const).map((which) => (
                  <label key={which}>
                    <input className="sr-only" type="radio" name={name} checked={limit === which} onChange={() => limitTo(which)} />
                    <span>{which === 'finishBy' ? 'Done by' : 'Add at most'}</span>
                  </label>
                ))}
              </fieldset>
              {limit === 'finishBy' ? (
                <input type="datetime-local" aria-label="Done by" value={form.finishByValue} onChange={(event) => patch({ finishByValue: event.target.value })} />
              ) : (
                <select aria-label="Add at most" value={form.addAtMost} onChange={(event) => patch({ addAtMost: Number(event.target.value) })}>
                  {TIME_BUDGETS.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {formatDuration(minutes * 60)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : null}
        </Switch>
        <Switch
          checked={protectsSurface(form)}
          onChange={(checked) => patch({ protectSurface: checked })}
          label="Protect surface finish"
          description={`Outer walls keep their sliced speed and acceleration, so they stay as loud as sliced. ${PROTECT_DEFAULT[timingOf(form)]}`}
        />
        {level === OWN_LIMITS ? null : (
          <>
            <Switch
              checked={form.limitAuxFan && LEVELS[level].auxFanMax !== null}
              disabled={LEVELS[level].auxFanMax === null}
              onChange={(checked) => patch({ limitAuxFan: checked })}
              label="Limit the auxiliary fan"
              description={fanText(level)}
            />
            <Switch
              checked={form.limitCoverFan && LEVELS[level].coverFanMax !== null}
              disabled={LEVELS[level].coverFanMax === null}
              onChange={(checked) => patch({ limitCoverFan: checked })}
              label="Quiet the top cover's fan"
              description={coverText(level)}
            />
          </>
        )}
        <Switch
          checked={form.lightOff}
          onChange={(checked) => patch({ lightOff: checked })}
          label="Chamber light off while it is quiet"
          description="For a printer in the bedroom. The camera then sees nothing: leave the light on if you make timelapses or want the printer to notice a failed print."
        />
        <Switch
          checked={form.abTest}
          onChange={(checked) => patch({ abTest: checked })}
          label="A/B test mode (for measuring with the noise meter)"
          description={AB_DESCRIPTION}
        />
        {form.abTest ? (
          <Switch
            checked={form.abAll}
            onChange={(checked) => patch({ abAll: checked })}
            label="Try all three levels in this print"
            description={AB_ALL_DESCRIPTION}
          />
        ) : null}
      </div>
    </fieldset>
  );
}
