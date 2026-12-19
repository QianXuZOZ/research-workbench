import { sqlite } from "@/lib/db";
import { nowIso } from "@/lib/utils";

export const MAX_ACTIVITY_LOGS = 5000;
const RETENTION_DAYS = 365;
let writesSincePrune = 0;

export function pruneActivityLogs() {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60_000).toISOString();
  sqlite.prepare(
    `DELETE FROM activity_logs
     WHERE created_at < ?
       AND id NOT IN (
         SELECT id FROM activity_logs ORDER BY created_at DESC, rowid DESC LIMIT ?
       )`,
  ).run(cutoff, MAX_ACTIVITY_LOGS);
}

export function logActivity(action: string, summary: string, entityType?: string, entityId?: string, details?: unknown) {
  sqlite.prepare("INSERT INTO activity_logs (id, action, entity_type, entity_id, summary, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), action, entityType ?? null, entityId ?? null, summary, details ? JSON.stringify(details) : null, nowIso());
  writesSincePrune += 1;
  if (writesSincePrune >= 50) {
    writesSincePrune = 0;
    pruneActivityLogs();
  }
}
