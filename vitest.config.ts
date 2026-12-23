import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The runners of the CI take over ten times longer than a laptop, more with coverage.
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/index.ts'],
      reporter: ['text', 'json', 'html', 'lcov'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
