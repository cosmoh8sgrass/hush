import { useEffect, useRef, useState } from 'react';
import { Footer, Header, SampleBanner } from './components/Chrome';
import { SAMPLE_MODE } from './engine';
import { useRoute } from './lib/hooks';
import { PATHS } from './lib/route';
import { HomePage } from './pages/Home';
import { HowPage } from './pages/How';
import { MeterPage } from './pages/Meter';
import { PrinterPage } from './pages/Printer';
import { TestPage } from './pages/Test';
import { ToolPage } from './pages/Tool';

const TITLES: Record<string, string> = {
  [PATHS.home]: 'Hush: night mode for the Snapmaker U1',
  [PATHS.quiet]: 'Quiet a file · Hush',
  [PATHS.test]: 'Test print · Hush',
  [PATHS.meter]: 'Noise meter · Hush',
  [PATHS.printer]: 'On the printer · Hush',
  [PATHS.how]: 'How it works · Hush',
};

export function App() {
  const route = useRoute();
  const mainRef = useRef<HTMLElement | null>(null);
  const firstRender = useRef(true);
  // The tool keeps its file and result while the owner reads another page, so it stays
  // mounted (hidden) once it has been opened.
  const [toolOpened, setToolOpened] = useState(route.path === PATHS.quiet);

  useEffect(() => {
    if (route.path === PATHS.quiet) setToolOpened(true);
    document.title = TITLES[route.path] ?? 'Page not found · Hush';
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // A hash change does not move focus or scroll on its own; do both so keyboard and
    // screen-reader users land at the top of the new page.
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [route.path]);

  const known = route.path in TITLES;

  return (
    <>
      <a className="skip-link" href="#main" onClick={(event) => {
        // "#main" would be read as a route; move focus by hand instead.
        event.preventDefault();
        mainRef.current?.focus();
      }}>
        Skip to content
      </a>
      {SAMPLE_MODE ? <SampleBanner /> : null}
      <Header path={route.path} onNight={known} />
      <main id="main" ref={mainRef} tabIndex={-1} className="site-main">
        {route.path === PATHS.home ? <HomePage /> : null}
        {toolOpened ? (
          <div hidden={route.path !== PATHS.quiet}>
            <ToolPage active={route.path === PATHS.quiet} />
          </div>
        ) : null}
        {route.path === PATHS.test ? <TestPage /> : null}
        {route.path === PATHS.meter ? <MeterPage route={route} /> : null}
        {route.path === PATHS.printer ? <PrinterPage /> : null}
        {route.path === PATHS.how ? <HowPage /> : null}
        {known ? null : (
          <section className="page page--narrow">
            <h1>Page not found</h1>
            <p>
              There is nothing at this address. <a href={`#${PATHS.home}`}>Go to the start page</a>.
            </p>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
