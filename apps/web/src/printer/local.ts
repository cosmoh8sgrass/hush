import { isHomeHost } from '@u1-hush/printer';

/**
 * Local mode: the page is served at home (the `hush ui` command, or a dev server), so it is
 * allowed to talk to the printer. The hosted site cannot offer this: its own policy keeps it from
 * connecting anywhere, and the printer does not answer pages of the internet.
 */
export const LOCAL_MODE: boolean = typeof location !== 'undefined' && isHomeHost(location.hostname);
