import { LEVELS, STOCK } from '@u1-hush/core';
import { ArrowRightIcon } from '../../components/icons';
import { formatNumber } from '../../lib/format';
import { DOCK_FAST_MOVE_SPEED, SLICED_XY_ACCEL } from '../../lib/physics';
import { PATHS } from '../../lib/route';

const NIGHT = LEVELS.night;

const CHANGES = [
  { title: 'Fast moves', heard: 'Motor and belt whine', from: STOCK.maxVelocity, to: NIGHT.travelSpeed, unit: 'mm/s', what: 'travel speed' },
  { title: 'Hard starts', heard: 'A shove on the frame', from: SLICED_XY_ACCEL, to: NIGHT.accel, unit: 'mm/s²', what: 'acceleration' },
  { title: 'Z-hops', heard: 'A thump on every hop', from: STOCK.maxZAccel, to: NIGHT.zAccel, unit: 'mm/s²', what: 'bed acceleration' },
  { title: 'Tool changes', heard: 'A clunk at the dock', from: DOCK_FAST_MOVE_SPEED, to: NIGHT.dockSpeed, unit: 'mm/s', what: 'dock speed' },
];

export function Changes() {
  return (
    <section className="band" aria-labelledby="changes-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="changes-title">It slows what you hear, and leaves the part alone</h2>
          <p>
            Night, next to a stock profile. The shape of the part, the extrusion and the temperatures are never changed.
          </p>
        </div>
        <ul className="changes">
          {CHANGES.map((c) => {
            const to = c.to ?? c.from;
            return (
              <li key={c.title}>
                <h3>{c.title}</h3>
                <p className="changes__heard">{c.heard}</p>
                <p className="changes__numbers">
                  <span className="sr-only">
                    {c.what} from {formatNumber(c.from)} to {formatNumber(to)} {c.unit}
                  </span>
                  <span aria-hidden="true">
                    {formatNumber(to)} <small>{c.unit}</small>
                  </span>
                </p>
                <div className="changes__bars" aria-hidden="true">
                  <span className="changes__bar changes__bar--from" />
                  <span className="changes__bar level-fill--night" style={{ width: `${(to / c.from) * 100}%` }} />
                </div>
                <p className="changes__from" aria-hidden="true">
                  {c.what}, from {formatNumber(c.from)}
                </p>
              </li>
            );
          })}
        </ul>
        <p>
          <a className="more" href={`#${PATHS.how}`}>
            See every rule and the firmware command behind it <ArrowRightIcon size={16} />
          </a>
        </p>
      </div>
    </section>
  );
}
