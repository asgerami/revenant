import { defineConfig } from 'vitest/config';

// Live Neon tests. Opt-in only: `pnpm --filter web test:db` (sets RUN_DB_TESTS=1).
export default defineConfig({
  test: { include: ['src/**/*.db.test.ts'], fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000 },
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
});
