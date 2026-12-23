import { defineConfig } from 'vitest/config';

/** The one-line installers of the site against a local mirror of a release: `pnpm test:install`. On Windows it needs dist/hush-windows-x64.exe. */
export default defineConfig({ test: { include: ['test/install/*.test.ts'], testTimeout: 60_000, hookTimeout: 240_000 } });
