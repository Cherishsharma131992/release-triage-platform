import { defineConfig } from 'vitest/config';

// Tests live under the platform and next to each integration (integrations/<kind>/<tool>/test).
export default defineConfig({
  test: {
    dir: '../..',
    include: ['platform/**/test/**/*.test.ts', 'integrations/**/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
