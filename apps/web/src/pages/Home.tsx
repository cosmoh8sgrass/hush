import { useEffect, useRef } from 'react';
import { ArrowRightIcon } from '../components/icons';
import { useLinkLanguage, useTexts } from '../i18n/language';
import { PATHS } from '../lib/route';
import { SampleReplay } from '../player/SampleReplay';
import { Landscape } from '../scene/Landscape';
import { Changes } from './home/Changes';
import { Chooser } from './home/Chooser';
import { Evidence } from './home/Evidence';
import { Hero } from './home/Hero';
import { HoursDemo } from './home/HoursDemo';
import { Measure } from './home/Measure';
import { ByItself, InBed, OnPrinter, Result } from './home/Product';
import { Questions } from './home/Questions';
import '../styles/home.css';

const MORNING = { horizon: 0.8, front: 1.05, tall: [0.12, 0.26] } as const;

/**
 * The browser lays out a section only when it comes near (`home.css`). Once there is time the others follow, one by one,
 * so that a picture of the whole page has all of it.
 */
function useWholePage() {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const later = window.requestIdleCallback ?? ((work: () => void) => window.setTimeout(work, 200));
    const sections = [...page.current!.querySelectorAll<HTMLElement>(':scope > section')];
    let left = false;
    const next = () => {
      const section = sections.shift();
      if (left || !section) return;
      section.style.contentVisibility = 'visible';
      for (const picture of section.querySelectorAll('img')) {
        picture.loading = 'eager';
        picture.decoding = 'sync';
      }
      later(next);
    };
    const start = () => later(next);
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
    return () => {
      left = true;
      window.removeEventListener('load', start);
    };
  }, []);
  return page;
}

export function HomePage() {
  const { replay, hours, hero, morning } = useTexts();
  const langOf = useLinkLanguage();
  const page = useWholePage();
  return (
    <div className="home" ref={page}>
      <Hero />

      <section className="band" aria-labelledby="replay-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="replay-title">{replay.title}</h2>
            <p>{replay.lede}</p>
          </div>
          <SampleReplay />
        </div>
      </section>

      <Result />

      <section className="band band--tint" aria-labelledby="hours-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="hours-title">{hours.title}</h2>
            <p>{hours.lede}</p>
          </div>
          <HoursDemo />
        </div>
      </section>

      <OnPrinter />
      <InBed />
      <ByItself />
      <Changes />
      <Evidence />
      <Chooser />
      <Measure />
      <Questions />

      <section className="morning on-night" aria-labelledby="morning-title">
        <Landscape level="night" sky="dawn" hills={8} lie={MORNING} />
        <div className="wrap morning__text">
          <h2 id="morning-title">{morning.title}</h2>
          <a className="button button--light button--large" href={`#${PATHS.quiet}`} hrefLang={langOf(`#${PATHS.quiet}`)}>
            {hero.quiet} <ArrowRightIcon size={18} />
          </a>
        </div>
      </section>
    </div>
  );
}
