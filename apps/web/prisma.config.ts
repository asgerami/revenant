import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load env files itself. The repo-root .env.local is the single source.
// CLI and migrations use the direct (unpooled) connection; the running app uses DATABASE_URL.
config({ path: path.resolve(__dirname, '../../.env.local'), quiet: true });
config({ quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env['DATABASE_URL_UNPOOLED'] ?? process.env['DATABASE_URL'] ?? '',
  },
});
