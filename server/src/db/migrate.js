import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { db, pool } from './client.js';

// Applies every SQL file in ../drizzle that has not run yet. Safe to run again.
const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));
await migrate(db, { migrationsFolder: folder });
console.log('Database is up to date.');
await pool.end();
