/**
 * The one place the hosted web app's address is written. The A/B test's meter link
 * points here; nothing in the command line tool ever connects to it.
 */
export const SITE_URL = 'https://u1-hush.cosmocodm2518.workers.dev';

/** Link that opens the phone noise meter with a plan (the text `encodePlan` returns). */
export function meterLink(planCode: string): string {
  return `${SITE_URL}/#/meter?plan=${encodeURIComponent(planCode)}`;
}
