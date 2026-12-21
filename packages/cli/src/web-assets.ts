import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RefusedError } from './errors.js';

/**
 * The built web app, keyed by the path it is served at ("index.html", "assets/app.js").
 *
 * This file is the source-checkout version: it reads `apps/web/dist` from disk. The release
 * build (scripts/build.ts) swaps it for a generated module with the same export that
 * carries the files inside the bundle, so a downloaded binary needs nothing next to it.
 */
export function loadWebAssets(): Map<string, Uint8Array> {
  const root = fileURLToPath(new URL('../../../apps/web/dist/', import.meta.url));
  if (!existsSync(join(root, 'index.html'))) {
    throw new RefusedError('The web app is not built yet. Run "pnpm --filter @u1-hush/web build" first, then "hush ui" again.');
  }
  const assets = new Map<string, Uint8Array>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    assets.set(path.slice(root.length).replaceAll('\\', '/'), new Uint8Array(readFileSync(path)));
  }
  return assets;
}
