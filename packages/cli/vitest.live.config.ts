import { defineConfig } from 'vitest/config';

/** `hush night` against live printers in Docker. Start it with `pnpm test:live`, which starts them. */
export default defineConfig({ test: { globalSetup: ['test/bundle.ts'], include: ['test/live/*.test.ts'], testTimeout: 90_000, hookTimeout: 90_000, fileParallelism: false } });
