// Creates (or resets) the first admin account from ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD in .env.
import { db, pool } from './client.js';
import { users } from './schema.js';
import { hashPassword } from '../auth/password.js';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const name = process.env.ADMIN_NAME?.trim() || 'Admin';
const password = process.env.ADMIN_PASSWORD ?? '';
if (!email || password.length < 10) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 10 characters) in server/.env first.');
  process.exit(1);
}
const passwordHash = await hashPassword(password);
await db
  .insert(users)
  .values({ email, name, passwordHash, role: 'ADMIN' })
  .onConflictDoUpdate({ target: users.email, set: { passwordHash, role: 'ADMIN', disabled: false } });
console.log(`Admin ready: ${email}. You can now remove ADMIN_PASSWORD from .env.`);
await pool.end();
