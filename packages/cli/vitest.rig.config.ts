import { defineConfig } from 'vitest/config';

/** `hush send` against Snapmaker's Moonraker fork in Docker. Start it with `pnpm test:rig`, which sets HUSH_RIG_URL. */
export default defineConfig({
  test: {
    globalSetup: ['test/bundle.ts'],
    include: ['test/rig/*.test.ts'],
    testTimeout: 60_000,
    // The tests share one server's file list, so they run in order.
    fileParallelism: false,
  },
});
