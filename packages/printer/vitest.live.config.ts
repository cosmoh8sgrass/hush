import { defineConfig } from 'vitest/config';

// Each file has printers of its own, so the files run side by side. Within one the order matters.
export default defineConfig({ test: { include: ['test/live/**/*.test.ts'], testTimeout: 90_000, hookTimeout: 90_000, poolOptions: { forks: { minForks: 1, maxForks: 2 } } } });
