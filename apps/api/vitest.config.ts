import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
  // Nest's decorators need real metadata emission; swc handles it faster than tsc.
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
