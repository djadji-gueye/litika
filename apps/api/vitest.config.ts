import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    // Load the root .env (DATABASE_URL, ...) like the Nest app does.
    env: loadEnv('test', '../../', ''),
  },
});