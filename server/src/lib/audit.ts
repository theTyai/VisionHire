import { db, type Tx } from '../db/client.js';
import { adminLog } from '../db/schema.js';

// Writes one line to the admin log. Useful when someone later asks "who changed this?".
export async function logAdmin(
  adminId: string, action: string, targetId: string | null, detail: Record<string, unknown> = {}, tx?: Tx,
) {
  await (tx ?? db).insert(adminLog).values({ adminId, action, targetId, detail });
}
