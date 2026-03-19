import { db } from '../db/client.js';
import { adminLog } from '../db/schema.js';

// Writes one line to the admin log. Useful when someone later asks "who changed this?".
export async function logAdmin(adminId, action, targetId, detail = {}, tx) {
  await (tx ?? db).insert(adminLog).values({ adminId, action, targetId, detail });
}
