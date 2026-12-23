/** Tell what answers at an address: a Snapmaker U1, another printer with Klipper, or something else. */

export interface FoundPrinter {
  /** As it is typed for `--printer`: without the port when that is Moonraker's own. */
  address: string;
  /** True for a Snapmaker U1. Snapmaker's Moonraker says so itself; the one other printers run has no such field. */
  u1: boolean;
  /** The name its owner gave it on the touchscreen, or null when it still has the one from the factory. */
  name: string | null;
  /** Klipper's state: "ready", "startup", "shutdown" or "error". */
  state: string;
}

/** `MACHINE_TYPE` in components/machine.py of Snapmaker's Moonraker. */
const U1 = 'Snapmaker U1';

async function resultAt(url: string, timeoutMs: number): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    const { result } = (await response.json()) as { result?: unknown };
    return response.ok && typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : null;
  } catch {
    // Off, not a web server, or another kind of one: all the same here.
    return null;
  }
}

/** Null when no Moonraker answers there. */
export async function identifyPrinter(host: string, port = 7125, timeoutMs = 2500): Promise<FoundPrinter | null> {
  const base = `http://${host}:${port}`;
  const info = await resultAt(`${base}/server/info`, timeoutMs);
  if (typeof info?.['klippy_state'] !== 'string') return null;
  const system = (await resultAt(`${base}/machine/system_info`, timeoutMs))?.['system_info'] as Record<string, unknown> | undefined;
  const product = system?.['product_info'] as Record<string, unknown> | undefined;
  const name = product?.['device_name'];
  return {
    address: port === 7125 ? host : `${host}:${port}`,
    u1: product?.['machine_type'] === U1,
    name: typeof name === 'string' && name !== '' && name !== U1 ? name : null,
    state: info['klippy_state'],
  };
}
