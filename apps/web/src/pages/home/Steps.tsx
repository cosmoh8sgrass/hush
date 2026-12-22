import type { ReactNode } from 'react';
import { CheckIcon, FileIcon, MoonIcon } from '../../components/icons';
import { useClock } from '../../lib/hooks';
import { Landscape } from '../../scene/Landscape';
import type { PaletteName } from '../../scene/draw';
import type { RidgeLevel } from '../../scene/ridges';

const LIE = { horizon: 0.6, front: 1.04, tall: [0.16, 0.34] } as const;

function Clock({ hour }: { hour: number }) {
  return useClock()(hour * 60);
}

interface Step {
  title: string;
  text: string;
  sky: PaletteName;
  level: RidgeLevel;
  picture: ReactNode;
}

const STEPS: readonly Step[] = [
  {
    title: 'Slice as usual',
    text: 'Use Snapmaker Orca and your normal profile, then export the plate as G-code.',
    sky: 'dusk',
    level: 'normal',
    picture: (
      <div className="card card--file">
        <FileIcon size={22} />
        <span>
          <strong>lamp.gcode.3mf</strong>
          <small>Sliced for the U1</small>
        </span>
      </div>
    ),
  },
  {
    title: 'Drop it on Hush',
    text: 'Pick a level and your quiet hours. You see every switch and the new finish time first.',
    sky: 'night',
    level: 'night',
    picture: (
      <div className="card card--plan">
        <span className="card__row">
          <span>Level</span>
          <strong>
            <MoonIcon size={16} /> Night
          </strong>
        </span>
        <span className="card__row">
          <span>Quiet from</span>
          <strong className="mono">
            <Clock hour={22} />
          </strong>
        </span>
        <span className="card__row">
          <span>until</span>
          <strong className="mono">
            <Clock hour={7} />
          </strong>
        </span>
      </div>
    ),
  },
  {
    title: 'Print the quiet file',
    text: 'Upload it in Fluidd and start it on the touchscreen. The printer runs its stock firmware.',
    sky: 'dawn',
    level: 'night',
    picture: (
      <div className="card card--done">
        <span className="card__tick">
          <CheckIcon size={18} />
        </span>
        <span>
          <strong>lamp_hush.gcode</strong>
          <small>Nothing to install</small>
        </span>
      </div>
    ),
  },
];

export function Steps() {
  return (
    <section className="band" aria-labelledby="steps-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="steps-title">Three steps, and nothing to install</h2>
        </div>
        <ol className="steps">
          {STEPS.map((step) => (
            <li key={step.title}>
              <div className="steps__frame" aria-hidden="true">
                <Landscape level={step.level} sky={step.sky} hills={6} lie={LIE} />
                {step.picture}
              </div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
