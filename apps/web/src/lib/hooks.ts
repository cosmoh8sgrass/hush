import { startTransition, useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { clockValue, formatClock, usesTwelveHours } from './format';
import { parseHash, type Route } from './route';
import { chooseTheme, currentTheme, onThemeChange, type Theme } from './theme';

export function useRoute(): Route {
  // The build renders the start page, where there is no address yet.
  const [route, setRoute] = useState<Route>(() => parseHash(typeof location === 'undefined' ? '' : location.hash));
  useEffect(() => {
    // A transition: the page on the screen stays until the code of the next one is here.
    const onChange = (): void => startTransition(() => setRoute(parseHash(location.hash)));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

/** Width of an element's content box, kept current. 0 until measured or while hidden. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Whether an element is on the screen. True until it has been looked at. */
export function useOnScreen<T extends HTMLElement>(): [(element: T | null) => void, boolean] {
  const [visible, setVisible] = useState(true);
  const observer = useRef<IntersectionObserver | null>(null);
  const attach = useCallback((element: T | null) => {
    observer.current?.disconnect();
    if (!element) return;
    observer.current = new IntersectionObserver(([entry]) => entry && setVisible(entry.isIntersecting));
    observer.current.observe(element);
  }, []);
  return [attach, visible];
}

export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore<Theme>(onThemeChange, currentTheme, () => 'dark');
  const toggle = useCallback(() => chooseTheme(currentTheme() === 'dark' ? 'light' : 'dark'), []);
  return [theme, toggle];
}

const never = (): (() => void) => () => {};

/** For the start page, which the build writes with 24-hour times: it turns to the visitor's own once it runs. */
export function useClock(): (minutes: number) => string {
  const twelve = useSyncExternalStore(never, usesTwelveHours, () => false);
  return (minutes) => (twelve ? formatClock : clockValue)(minutes * 60_000, 0);
}

/** A clock that ticks, for labels such as "Print starts: now (21:04)". */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export type CopyState = 'idle' | 'copied' | 'failed';

/** Copy text to the clipboard and report the outcome for a few seconds. */
export function useCopy(): [CopyState, (text: string) => void] {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = useCallback((text: string) => {
    const settle = (next: CopyState): void => {
      setState(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 2500);
    };
    if (!navigator.clipboard) {
      settle('failed');
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => settle('copied'),
      () => settle('failed'),
    );
  }, []);
  return [state, copy];
}

/**
 * Takes files dropped anywhere on the page, and a miss never makes the browser navigate to the
 * file and throw the page away. True while files are dragged over it.
 */
export function useDroppedFiles(active: boolean, take: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!active) return;
    const hasFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onOver = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const onLeave = (event: DragEvent): void => {
      if (event.relatedTarget === null) setDragging(false);
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) take(files);
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [active, take]);
  return dragging;
}
