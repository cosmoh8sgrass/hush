import { defineConfig } from 'vitest/config';

/** The image of docker/, built from dist/hush.mjs and run in front of Snapmaker's Moonraker fork: `pnpm test:docker`. */
export default defineConfig({ test: { include: ['test/home-server/*.test.ts'], testTimeout: 60_000, hookTimeout: 240_000 } });
