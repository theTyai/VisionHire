import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config.js';
import * as schema from './schema.js';

// A pool keeps a few database connections open and lends them out, so each request
// does not have to connect from scratch. 20 is plenty for 300 students (see docs/capacity.md).
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 20 });

// numeric columns arrive as strings ("12.50"); that is deliberate, so no rounding happens by accident.
export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
