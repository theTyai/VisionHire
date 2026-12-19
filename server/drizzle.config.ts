import { defineConfig } from 'drizzle-kit';

// drizzle-kit reads src/db/schema.ts and writes SQL migration files to ./drizzle.
// Run `npm run db:generate` after changing the schema, then `npm run db:migrate`.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://localhost/vision_club' },
});
