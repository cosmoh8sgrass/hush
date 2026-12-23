import { useId, useState } from 'react';
import { DownloadIcon } from '../../components/icons';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';

/** Each slicer has its own names for its U1 presets, so each has its own set. The build makes the ZIP files from `presets/<id>` (build/presets.ts). */
const SLICERS = [
  { id: 'snapmaker-orca', name: 'Snapmaker Orca', count: 18, example: 'Hush Night 0.20mm Standard' },
  { id: 'orcaslicer', name: 'OrcaSlicer', count: 37, example: 'Hush Night 0.20 Standard' },
] as const;

export function SlicerPresets() {
  const group = useId();
  const [slicer, setSlicer] = useState<(typeof SLICERS)[number]>(SLICERS[0]);
  return (
    <section className="step" aria-labelledby="step-presets">
      <h2 id="step-presets">Or slice it quiet</h2>
      <p className="lede">
        Add Hush to your slicer and pick it like any other process. There is a quiet twin of all {slicer.count} presets {slicer.name} ships for the U1.
      </p>
      <fieldset className="segments">
        <legend className="sr-only">Your slicer</legend>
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
            <DownloadIcon size={18} /> {LEVEL_LOOK[id].name} presets
          </a>
        ))}
      </div>
      <ol className="print-steps">
        <li>
          In {slicer.name}, open <strong>File, Import, Import Configs</strong> (not Import Zip Archive) and choose the ZIP as it is.
        </li>
        <li>
          Under <strong>Process</strong>, pick the twin of the preset you use, such as <strong>{slicer.example}</strong>. Slice and print as always.
        </li>
      </ol>
      <p className="muted">
        A preset slows the toolhead for the whole print. A quiet file also softens the bed and the tool changes, can keep to your quiet hours, and tells you the finish time before
        you print.
      </p>
    </section>
  );
}
