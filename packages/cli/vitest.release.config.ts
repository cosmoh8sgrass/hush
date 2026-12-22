import { defineConfig } from 'vitest/config';

/**
 * The suite for a built file: `HUSH_CLI=dist/hush-linux-x64 vitest run --config vitest.release.config.ts`.
 * It is the normal suite plus the tests that need what only a build has (the web app inside it).
 */
export default defineConfig({
  test: {
    globalSetup: ['test/bundle.ts'],
    include: ['test/*.test.ts', 'test/release/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
