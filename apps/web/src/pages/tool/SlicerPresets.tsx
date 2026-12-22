import { DownloadIcon } from '../../components/icons';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';

/** The build makes these ZIP files from `presets/snapmaker-orca` (build/presets.ts). */
const zipOf = (level: string): string => `./presets/hush-${level}-snapmaker-orca.zip`;

export function SlicerPresets() {
  return (
    <section className="step" aria-labelledby="step-presets">
      <h2 id="step-presets">Or slice it quiet</h2>
      <p className="lede">Add Hush to Snapmaker Orca and pick it like any other process. There is a quiet twin of all 18 presets Orca ships for the U1.</p>
      <div className="presets">
        {QUIET_LEVELS.map((id) => (
          <a key={id} className="button button--large" href={zipOf(id)} download>
            <DownloadIcon size={18} /> {LEVEL_LOOK[id].name} presets
          </a>
        ))}
      </div>
      <ol className="print-steps">
        <li>
          In Snapmaker Orca, open <strong>File, Import, Import Configs</strong> (not Import Zip Archive) and choose the ZIP as it is.
        </li>
        <li>
          Under <strong>Process</strong>, pick the twin of the preset you use, such as <strong>Hush Night 0.20mm Standard</strong>. Slice and print as always.
        </li>
      </ol>
      <p className="muted">
        A preset slows the toolhead for the whole print. A quiet file also softens the bed and the tool changes, can keep to your quiet hours, and tells you the finish time before
        you print.
      </p>
    </section>
  );
}
