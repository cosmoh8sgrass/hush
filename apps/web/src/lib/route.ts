/**
 * Hash routes: `#/meter?plan=…`. Everything after `#` stays in the browser, so a plan
 * shared by QR code is never sent to the server that hosts the page.
 */

export interface Route {
  /** Always starts with "/". */
  path: string;
  query: Record<string, string>;
}

export const PATHS = {
  home: '/',
  quiet: '/quiet',
  test: '/test',
  meter: '/meter',
  printer: '/printer',
  how: '/how',
} as const;

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function parseHash(hash: string): Route {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const mark = raw.indexOf('?');
  const pathPart = mark === -1 ? raw : raw.slice(0, mark);
  const queryPart = mark === -1 ? '' : raw.slice(mark + 1);

  const trimmed = pathPart.replace(/\/+$/, '');
  const path = trimmed === '' ? '/' : trimmed.startsWith('/') ? trimmed : `/${trimmed}`;

  const query: Record<string, string> = {};
  for (const pair of queryPart.split('&')) {
    if (pair === '') continue;
    const eq = pair.indexOf('=');
    // Not URLSearchParams: it turns "+" into a space, which would change a value that was not escaped.
    const key = decode(eq === -1 ? pair : pair.slice(0, eq));
    if (key !== '') query[key] = decode(eq === -1 ? '' : pair.slice(eq + 1));
  }
  return { path, query };
}

export function buildHash(path: string, query: Record<string, string> = {}): string {
  const pairs = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  return `#${path}${pairs.length > 0 ? `?${pairs.join('&')}` : ''}`;
}

/** The encoded plan carried by a meter link, or null when the link has none. */
export function planFromRoute(route: Route): string | null {
  if (route.path !== PATHS.meter) return null;
  const plan = route.query['plan'];
  return plan !== undefined && plan !== '' ? plan : null;
}

/**
 * Absolute link that opens the noise meter with a plan. `pageUrl` is the address of the
 * app without its hash. Sample data keeps its marker so the meter page shows the banner too.
 */
export function meterLink(pageUrl: string, encodedPlan: string, sample: boolean): string {
  const base = pageUrl.split('#')[0]?.split('?')[0] ?? '';
  return `${base}${sample ? '?mock=1' : ''}${buildHash(PATHS.meter, { plan: encodedPlan })}`;
}
