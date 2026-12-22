import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['test/bundle.ts'],
    include: ['test/*.test.ts'],
    // Every test starts the real command as its own process, and one run simulates a whole
    // print up to three times. On a small CI machine a single run can take several seconds.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
