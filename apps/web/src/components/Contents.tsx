import { useEffect, useRef, useState } from 'react';

interface Entry {
  id: string;
  title: string;
}

/** The list of a long page's sections, read from its headings so the two cannot differ. */
export function Contents() {
  const root = useRef<HTMLElement | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const headings = Array.from(root.current!.parentElement!.querySelectorAll('h2'));
    headings.forEach((heading, i) => (heading.id ||= `section-${i + 1}`));
    setEntries(headings.map((h) => ({ id: h.id, title: h.firstChild?.textContent ?? '' })));
    // The section that crosses the upper third of the window is the one being read.
    const watch = new IntersectionObserver(
      (seen) => seen.forEach((entry) => entry.isIntersecting && setCurrent(entry.target.querySelector('h2')?.id ?? null)),
      { rootMargin: '-20% 0px -70% 0px' },
    );
    headings.forEach((h) => h.parentElement && watch.observe(h.parentElement));
    return () => watch.disconnect();
  }, []);

  return (
    <nav className="contents" aria-label="On this page" ref={root}>
      <ul>
        {entries.map((entry) => (
          <li key={entry.id}>
            <a
              href={`#${entry.id}`}
              aria-current={current === entry.id ? 'true' : undefined}
              onClick={(event) => {
                // The part after # names a page here, so the jump is made by hand.
                event.preventDefault();
                const heading = document.getElementById(entry.id);
                heading?.scrollIntoView({ block: 'start' });
                heading?.setAttribute('tabindex', '-1');
                heading?.focus({ preventScroll: true });
              }}
            >
              {entry.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
