import { LEVELS, OWN_LIMITS, type JoltCount } from '@u1-hush/core';
import { useCallback, useId } from 'react';
import { Switch } from '../../components/Switch';
import { LevelMark, SlidersIcon } from '../../components/icons';
import type { QuietPolicy } from '@u1-hush/core';
import { useWords } from '../../i18n/tool';
import { toDateTimeInputValue } from '../../lib/format';
import { CAP_ROWS, formatCap, LEVEL_LOOK, limitsLine, QUIET_LEVELS } from '../../lib/levels';
import { Landscape } from '../../scene/Landscape';
import { levelOf, protectsSurface, timingOf, type FormState, type LevelPick } from './form';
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
  const words = useWords();
  const { picker: t, open, levels, format } = words;
  const { level, own } = form;
  const name = useId();
  const onOwn = useCallback((changed: FormState['own']) => patch({ own: changed }), [patch]);
  // The sliders start at the level the owner was on, until one has been moved.
  const pickOwn = (): void =>
    patch({ level: OWN_LIMITS, own: level !== OWN_LIMITS && Object.keys(own.changes).length === 0 ? { base: level, changes: {} } : own });
  return (
    <fieldset className="field-group">
      <legend className="sr-only">{open.howQuiet}</legend>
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
                <span className="level-card__summary">{t.about[id]}</span>
                {policy.travelSpeed !== null && policy.accel !== null ? (
                  <span className="level-card__caps">
                    {t.travel(format.number(policy.travelSpeed))}
                    <br />
                    {t.accel(format.number(policy.accel))}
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
              <span className="level-card__name">{levels.own}</span>
              <span className="level-card__check" aria-hidden="true" />
            </span>
            {costs && level === OWN_LIMITS ? <Cost cost={costs[OWN_LIMITS]} /> : null}
            <span className="level-card__summary">
              {level === OWN_LIMITS ? format.sentence(limitsLine(levelOf(form) as QuietPolicy, words)) : t.ownAbout}
            </span>
          </span>
        </label>
      </div>
      {level === OWN_LIMITS ? <OwnLimits own={own} onChange={onOwn} /> : null}

      <p className="muted small">{format.join(costs ? t.joltNote : '', t.hills)}</p>

      <details className="disclosure">
        <summary>{t.caps}</summary>
        <CapsTable selected={level} />
      </details>
    </fieldset>
  );
}

function Cost({ cost }: { cost: LevelCost | undefined }) {
  const { picker: t, format } = useWords();
  return (
    <span className="level-card__cost">
      {cost ? (
        <>
          {t.cost(<strong>{cost.added}</strong>, cost.finish)}
          {cost.jolts && cost.jolts.before > 0 ? (
            <span className="level-card__jolts">
              {t.jolts(format.number(cost.jolts.before))} <span aria-hidden="true">→</span>
              <span className="sr-only">{t.become}</span> <b>{format.number(cost.jolts.after)}</b>
            </span>
          ) : null}
        </>
      ) : (
        <span className="level-card__waiting">{t.waiting}</span>
      )}
    </span>
  );
}

function CapsTable({ selected }: { selected: LevelPick }) {
  const words = useWords();
  const { picker: t, levels } = words;
  return (
    <div className="table-scroll">
      <table className="data-table caps-table">
        <caption className="sr-only">{t.capsCaption}</caption>
        <thead>
          <tr>
            <th scope="col">{t.limit}</th>
            {QUIET_LEVELS.map((id) => (
              <th key={id} scope="col" className={`num${selected === id ? ' is-selected' : ''}`}>
                <span className={`legend__swatch level-fill--${id}`} aria-hidden="true" /> {LEVEL_LOOK[id].name}
                {selected === id ? <span className="sr-only"> {t.selected}</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CAP_ROWS.map((row) => (
            <tr key={row.key}>
              <th scope="row">
                {levels.caps[row.key].label}
                {row.unit ? <span className="unit"> {row.unit}</span> : null}
                <span className="caps-table__hint">{levels.caps[row.key].hint}</span>
              </th>
              {QUIET_LEVELS.map((id) => (
                <td key={id} className={`num${selected === id ? ' is-selected' : ''}`}>
                  {formatCap(LEVELS[id], row, words)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">{t.capsNote}</p>
    </div>
  );
}

/** Minutes. */
const TIME_BUDGETS = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360] as const;

export function Extras({ form, patch, now }: { form: FormState; patch: Patch; now: number }) {
  const { extras: t, format } = useWords();
  const { level } = form;
  const limit = form.abTest ? 'none' : form.timeLimit;
  const name = useId();
  const share = (of: number | null): number | null => (of === null ? null : Math.round(of * 100));
  const limitTo = (timeLimit: FormState['timeLimit']): void => patch({ timeLimit, finishByValue: form.finishByValue || toDateTimeInputValue(now + 12 * 3600_000) });
  return (
    <fieldset className="field-group">
      <legend className="sr-only">{t.title}</legend>
      <div className="extras">
        <Switch
          checked={limit !== 'none'}
          disabled={form.abTest}
          onChange={(checked) => limitTo(checked ? 'finishBy' : 'none')}
          label={t.time}
          description={t.timeAbout}
        >
          {limit !== 'none' ? (
            <div className="time-limit">
              <fieldset className="segments">
                <legend className="sr-only">{t.which}</legend>
                {(['finishBy', 'addAtMost'] as const).map((which) => (
                  <label key={which}>
                    <input className="sr-only" type="radio" name={name} checked={limit === which} onChange={() => limitTo(which)} />
                    <span>{which === 'finishBy' ? t.doneBy : t.addAtMost}</span>
                  </label>
                ))}
              </fieldset>
              {limit === 'finishBy' ? (
                <input type="datetime-local" aria-label={t.doneBy} value={form.finishByValue} onChange={(event) => patch({ finishByValue: event.target.value })} />
              ) : (
                <select aria-label={t.addAtMost} value={form.addAtMost} onChange={(event) => patch({ addAtMost: Number(event.target.value) })}>
                  {TIME_BUDGETS.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {format.duration(minutes * 60)}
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
          label={t.surface}
          description={format.join(t.surfaceAbout, t.surfaceDefault[timingOf(form)])}
        />
        {level === OWN_LIMITS ? null : (
          <>
            <Switch
              checked={form.limitAuxFan && LEVELS[level].auxFanMax !== null}
              disabled={LEVELS[level].auxFanMax === null}
              onChange={(checked) => patch({ limitAuxFan: checked })}
              label={t.auxFan}
              description={t.auxFanAbout(LEVEL_LOOK[level].name, share(LEVELS[level].auxFanMax), LEVELS[level].partFanMax === null)}
            />
            <Switch
              checked={form.limitCoverFan && LEVELS[level].coverFanMax !== null}
              disabled={LEVELS[level].coverFanMax === null}
              onChange={(checked) => patch({ limitCoverFan: checked })}
              label={t.coverFan}
              description={t.coverFanAbout(LEVEL_LOOK[level].name, share(LEVELS[level].coverFanMax))}
            />
          </>
        )}
        <Switch
          checked={form.lightOff}
          onChange={(checked) => patch({ lightOff: checked })}
          label={t.light}
          description={t.lightAbout}
        />
        <Switch
          checked={form.abTest}
          onChange={(checked) => patch({ abTest: checked })}
          label={t.ab}
          description={t.abAbout}
        />
        {form.abTest ? (
          <Switch
            checked={form.abAll}
            onChange={(checked) => patch({ abAll: checked })}
            label={t.abAll}
            description={t.abAllAbout}
          />
        ) : null}
      </div>
    </fieldset>
  );
}
