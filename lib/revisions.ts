import { sqlite } from "@/lib/db";
import { nowIso } from "@/lib/utils";

export const MAX_REVISIONS_PER_ENTITY = 50;

export type RevisionItem = { id: string; actor: string; snapshot: string; createdAt: string };

export function saveRevision(entityType: string, entityId: string, snapshot: unknown, actor = "user") {
  sqlite.prepare("INSERT INTO record_revisions (id,entity_type,entity_id,actor,snapshot,created_at) VALUES (?,?,?,?,?,?)")
    .run(crypto.randomUUID(), entityType, entityId, actor, JSON.stringify(snapshot), nowIso());
  sqlite.prepare(
    `DELETE FROM record_revisions
     WHERE entity_type = ? AND entity_id = ?
       AND id NOT IN (
         SELECT id FROM record_revisions
         WHERE entity_type = ? AND entity_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?
       )`,
  ).run(entityType, entityId, entityType, entityId, MAX_REVISIONS_PER_ENTITY);
}

export function listRevisions(entityType: string, entityId: string, limit = 20): RevisionItem[] {
  return sqlite.prepare("SELECT id,actor,snapshot,created_at AS createdAt FROM record_revisions WHERE entity_type=? AND entity_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .all(entityType, entityId, Math.min(100, Math.max(1, limit))) as RevisionItem[];
}
