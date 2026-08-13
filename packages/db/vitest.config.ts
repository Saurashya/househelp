import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration only — these need a real Postgres with PostGIS (§23).
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
