import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
      include: ['packages/*/src/**/*.ts', 'packages/*/src/**/*.tsx'],
      exclude: ['packages/runtime/src/testing/**', 'packages/presentation-gl/src/testing/**'],
      thresholds: {
        statements: 90,
        branches: 80,
        functions: 88,
        lines: 93,
      },
    },
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'packages/plugin-sdk/test/**/*.test.ts',
            'packages/runtime/test/**/*.test.ts',
            'packages/cli/test/**/*.test.ts',
            'packages/wasm-expr/test/**/*.test.ts',
            'packages/avg-plugins/test/**/*.test.ts',
          ],
        },
      },
      {
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: [
            'packages/presentation-core/test/**/*.test.ts',
            'packages/presentation-dom/test/**/*.test.ts',
            'packages/presentation-gl/test/**/*.test.ts',
            'packages/web/test/**/*.test.ts',
          ],
        },
      },
    ],
  },
});
