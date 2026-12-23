/**
 * Whether the printer answers a web page depends on the address in the browser's address bar.
 * Snapmaker's Moonraker answers pages from the names on its list (`cors_domains` in the shipped
 * moonraker.conf: localhost, and names ending in .local or .lan, those without a port) and from
 * any address of a home network (`check_cors` in components/authorization.py).
 */

const IS_NUMBER = /^\d+\.\d+\.\d+\.\d+$/;
/** The IPv4 ranges among the `trusted_clients` that Snapmaker ships. */
const HOME_NUMBER = /^(10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./;
/** What a router or the computers themselves call something at home. A name on the internet has a dot and another ending. */
const HOME_NAME = /^[^.:[\]]+$|\.(local|lan|home|internal|home\.arpa)$/;

/** True for a page that is served at home, on this computer or another one, and false for a site on the internet. */
export function isHomeHost(hostname: string): boolean {
  return IS_NUMBER.test(hostname) ? HOME_NUMBER.test(hostname) : HOME_NAME.test(hostname);
}

/**
 * Why the printer will not answer a page that was opened at this origin, or null when it does.
 * The browser says no more than "failed", so the likely reason has to come from here.
 */
export function originProblem(origin: string): string | null {
  const { protocol, hostname, port, host } = new URL(origin);
  if (protocol !== 'http:') return 'Your browser does not let a page opened over https talk to the printer. Open this page with http and the number address of the computer that runs Hush.';
  if (hostname === 'localhost' || IS_NUMBER.test(hostname) || (port === '' && /\.(local|lan)$/.test(hostname))) return null;
  return `The printer does not answer a page that was opened as ${host}. Open this page by the number address of the computer that runs Hush, such as http://192.168.1.20${port === '' ? '' : `:${port}`}.`;
}
