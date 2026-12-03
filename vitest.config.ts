import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['packages/runtime/test/**/*.test.ts', 'packages/plugin-sdk/test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: ['packages/presentation-dom/test/**/*.test.ts'],
        },
      },
    ],
  },
});
