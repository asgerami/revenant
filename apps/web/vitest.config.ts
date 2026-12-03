import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/**/*.test.ts'], exclude: ['**/node_modules/**', '**/*.db.test.ts'] },
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
});
