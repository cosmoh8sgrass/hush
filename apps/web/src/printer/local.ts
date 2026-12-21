/**
 * Local mode: the page is served from the owner's own computer (the `hush ui` command, or
 * a dev server), so it is allowed to talk to the printer. The printer's Moonraker only
 * answers pages whose origin is `localhost` (its `cors_domains`) or an address it trusts
 * such as 127.0.0.1 (`check_cors` in components/authorization.py), which is why the
 * hosted site cannot offer this.
 */
export function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

export const LOCAL_MODE: boolean = typeof location !== 'undefined' && isLocalHost(location.hostname);
