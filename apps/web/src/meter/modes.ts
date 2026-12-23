import { buildHash, meterLink, PATHS, type Route } from '../lib/route';

/** The things the meter can find out, each at its own address: `#/meter?do=quick`. */
export const MODES = ['quick', 'speeds', 'night', 'compare'] as const;
export type Mode = (typeof MODES)[number];

export function modeFromRoute(route: Route): Mode | null {
  const wanted = route.query['do'];
  return MODES.find((mode) => mode === wanted) ?? null;
}

/** `ab` is made on its own page: the print comes first, and its link brings the owner back here. */
export function modeLink(mode: Mode | 'ab' | null, plan: string | null = null): string {
  if (mode === 'ab') return buildHash(PATHS.test);
  return buildHash(PATHS.meter, { ...(mode ? { do: mode } : {}), ...(plan ? { plan } : {}) });
}

/** Absolute link that opens the night log with a print's plan. */
export function nightLink(pageUrl: string, encodedPlan: string): string {
  return `${meterLink(pageUrl, encodedPlan).split('#')[0]}${modeLink('night', encodedPlan)}`;
}
