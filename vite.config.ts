import { defineConfig } from 'vitest/config';

// Relative base so the build runs from any static host or sub-path (GitHub Pages included).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900, sourcemap: false },
  server: { host: true },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 120_000 },
});
