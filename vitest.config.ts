import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/integration/**'],
          environment: 'node',
          restoreMocks: true,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/cli/**', 'src/mcp/docs/**'],
      reporter: ['text-summary', 'text', 'lcov'],
      thresholds: {
        lines: 90,
        branches: 85,
        functions: 90,
        statements: 90,
        'src/garmin/auth.ts': { lines: 95, branches: 90 },
        'src/garmin/http.ts': { lines: 95, branches: 90 },
        'src/security/**': { lines: 95, branches: 90 },
        'src/config/policy.ts': { lines: 95, branches: 90 },
      },
    },
  },
});
