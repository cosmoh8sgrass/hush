import { ArrowRightIcon } from '../components/icons';
import { PATHS } from '../lib/route';
import { SampleReplay } from '../player/SampleReplay';
import { Landscape } from '../scene/Landscape';
import { Changes } from './home/Changes';
import { Evidence } from './home/Evidence';
import { Hero } from './home/Hero';
import { HoursDemo } from './home/HoursDemo';
import { Measure } from './home/Measure';
import { Questions } from './home/Questions';
import { Steps } from './home/Steps';
import '../styles/home.css';

const MORNING = { horizon: 0.8, front: 1.05, tall: [0.12, 0.26] } as const;

export function HomePage() {
  return (
    <div className="home">
      <Hero />

      <section className="band" aria-labelledby="replay-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="replay-title">The same moves, in less of a rush</h2>
            <p>One printer as sliced and one at Night, drawing the same path side by side. Pick a side to hear its motors.</p>
          </div>
          <SampleReplay />
        </div>
      </section>

      <section className="band band--tint" aria-labelledby="hours-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="hours-title">Only the hours you need</h2>
            <p>Layers inside your quiet hours print gently. The rest print exactly as sliced.</p>
          </div>
          <HoursDemo />
        </div>
      </section>

      <Changes />
      <Evidence />
      <Steps />
      <Measure />
      <Questions />

      <section className="morning on-night" aria-labelledby="morning-title">
        <Landscape level="night" sky="dawn" hills={8} lie={MORNING} />
        <div className="wrap morning__text">
          <h2 id="morning-title">Wake up to a finished print</h2>
          <a className="button button--light button--large" href={`#${PATHS.quiet}`}>
            Quiet a file <ArrowRightIcon size={18} />
          </a>
        </div>
      </section>
    </div>
  );
}
