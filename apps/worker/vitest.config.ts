import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** Integration tests boot the real Nest app, so they need the real .env. */
function loadRootEnv(): Record<string, string> {
  try {
    const raw = readFileSync(resolve(__dirname, '../../.env'), 'utf8');
    return Object.fromEntries(
      raw
        .split('\n')
        .filter((l) => l.trim() && !l.startsWith('#'))
        .map((l) => {
          const i = l.indexOf('=');
          return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
        }),
    );
  } catch {
    return {};
  }
}

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    globals: false,
    fileParallelism: false,
    testTimeout: 20_000,
    env: { ...loadRootEnv(), NODE_ENV: 'test' },
  },
  // Nest's decorators need real metadata emission; swc handles it faster than tsc.
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
