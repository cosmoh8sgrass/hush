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
  follow: '/follow',
  printer: '/printer',
  how: '/how',
  proof: '/proof',
  compare: '/compare',
  twoFiles: '/two-files',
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

/** The site everybody can open. Links go there when the page they are made on is no use to a phone. */
export const SITE_URL = 'https://u1-hush.cosmocodm2518.workers.dev/';

/**
 * Where a link for a phone starts. A page of `hush ui` lies on this computer alone, or at an
 * address without https in the home network, where phones do not let a page listen.
 */
function phoneBase(pageUrl: string, listens: boolean): string {
  const { protocol, hostname, origin, pathname } = new URL(pageUrl);
  if (protocol === 'https:') return `${origin}${pathname}`;
  const onlyHere = hostname === 'localhost' || hostname === '[::1]' || hostname.startsWith('127.');
  return onlyHere || listens ? SITE_URL : `${origin}${pathname}`;
}

/** A print to follow on another screen. */
export interface Followed {
  name: string;
  /** The plan as text, as in a meter link. */
  plan: string;
  /** Epoch milliseconds. */
  startAt: number;
}

/** Absolute link that follows a print. The start is in whole minutes, to keep the QR code small. */
export function followLink(pageUrl: string, { name, plan, startAt }: Followed): string {
  return `${phoneBase(pageUrl, false)}${buildHash(PATHS.follow, { name, at: Math.round(startAt / 60_000).toString(36), plan })}`;
}

export function followedFromRoute({ query }: Route): Followed | null {
  const { name = '', at = '', plan = '' } = query;
  const minutes = /^[0-9a-z]{1,7}$/.test(at) ? parseInt(at, 36) : NaN;
  return plan !== '' && Number.isFinite(minutes) ? { name, plan, startAt: minutes * 60_000 } : null;
}

/** Absolute link that opens the noise meter with a plan. `pageUrl` is the address of this page. */
export function meterLink(pageUrl: string, encodedPlan: string): string {
  return `${phoneBase(pageUrl, true)}${buildHash(PATHS.meter, { plan: encodedPlan })}`;
}
