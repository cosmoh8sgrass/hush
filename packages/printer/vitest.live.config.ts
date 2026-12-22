import { defineConfig } from 'vitest/config';

// The tests share live printers and run in the order they are written.
export default defineConfig({ test: { include: ['test/live/**/*.test.ts'], testTimeout: 90_000, hookTimeout: 90_000, fileParallelism: false } });
