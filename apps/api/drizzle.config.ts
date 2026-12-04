import { defineConfig } from 'drizzle-kit';

const url = process.env.DATABASE_URL;

/** drizzle-kit configuration. `generate` needs no database; `migrate` reads DATABASE_URL. */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: false,
  ...(url ? { dbCredentials: { url } } : {}),
});
