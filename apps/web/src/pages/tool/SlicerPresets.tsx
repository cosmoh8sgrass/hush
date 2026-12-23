import { useId, useState } from 'react';
import { DownloadIcon } from '../../components/icons';
import { useWords } from '../../i18n/tool';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';

/** Each slicer has its own names for its U1 presets, so each has its own set. The build makes the ZIP files from `presets/<id>` (build/presets.ts). */
const SLICERS = [
  { id: 'snapmaker-orca', name: 'Snapmaker Orca', count: 18, example: 'Hush Night 0.20mm Standard' },
  { id: 'orcaslicer', name: 'OrcaSlicer', count: 37, example: 'Hush Night 0.20 Standard' },
] as const;

export function SlicerPresets() {
  const { presets: t } = useWords();
  const group = useId();
  const [slicer, setSlicer] = useState<(typeof SLICERS)[number]>(SLICERS[0]);
  return (
    <section className="step" aria-labelledby="step-presets">
      <h2 id="step-presets">{t.title}</h2>
      <p className="lede">{t.lede(slicer.count, slicer.name)}</p>
      <fieldset className="segments">
        <legend className="sr-only">{t.slicer}</legend>
        {SLICERS.map((one) => (
          <label key={one.id}>
            <input className="sr-only" type="radio" name={group} checked={slicer === one} onChange={() => setSlicer(one)} />
            <span>{one.name}</span>
          </label>
        ))}
      </fieldset>
      <div className="presets">
        {QUIET_LEVELS.map((id) => (
          <a key={id} className="button button--large" href={`./presets/hush-${id}-${slicer.id}.zip`} download>
            <DownloadIcon size={18} /> {t.get(LEVEL_LOOK[id].name)}
          </a>
        ))}
      </div>
      <ol className="print-steps">
        <li>{t.import(slicer.name)}</li>
        <li>{t.pick(slicer.example)}</li>
      </ol>
      <p className="muted">{t.note}</p>
    </section>
  );
}
