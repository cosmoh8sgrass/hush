import { defineConfig } from 'vitest/config';

// test/live/ needs printers that answer: vitest.live.config.ts runs it. The choice is made here
// and not in package.json, where a Unix shell would expand the pattern before vitest sees it.
export default defineConfig({ test: { include: ['test/*.test.ts'] } });
