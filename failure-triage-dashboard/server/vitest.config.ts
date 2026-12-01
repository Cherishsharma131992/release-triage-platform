import { defineConfig } from 'vitest/config';

// Tests live next to each integration (project-management/, test-case-management/) and under the dashboard.
export default defineConfig({
  test: {
    dir: '../..',
    include: ['failure-triage-dashboard/**/test/**/*.test.ts', 'project-management/**/test/**/*.test.ts', 'test-case-management/**/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
