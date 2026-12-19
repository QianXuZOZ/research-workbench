import { sqlite } from "@/lib/db";
import { entityExists } from "@/lib/services/links";
import { isValidEntityType } from "@/lib/services/records";
import { ServiceError, nowIso } from "@/lib/utils";

export type TagSummary = {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  count: number;
};

export type EntityTag = {
  id: string;
  name: string;
  color: string;
};

const VALID_TAG_COLORS = new Set(["cyan", "blue", "green", "amber", "red", "slate", "violet"]);

export function listTags(): TagSummary[] {
  return sqlite.prepare(
    `SELECT t.id, t.name, t.color, t.created_at AS createdAt, COUNT(rt.tag_id) AS count
     FROM tags t
     LEFT JOIN record_tags rt ON rt.tag_id = t.id
     GROUP BY t.id
     ORDER BY count DESC, t.name ASC`,
  ).all() as TagSummary[];
}

export function getEntityTags(entityType: string, entityId: string): EntityTag[] {
  if (!isValidEntityType(entityType)) return [];
  return sqlite.prepare(
    `SELECT t.id, t.name, t.color
     FROM record_tags rt
     INNER JOIN tags t ON t.id = rt.tag_id
     WHERE rt.entity_type = ? AND rt.entity_id = ?
     ORDER BY t.name ASC`,
  ).all(entityType, entityId) as EntityTag[];
}

export function setEntityTags(
  entityType: string,
  entityId: string,
  rawNames: string[],
  color = "cyan",
): EntityTag[] {
  if (!isValidEntityType(entityType) || !/^[0-9a-f-]{36}$/i.test(entityId)) {
    throw new ServiceError("记录标识无效", 400, "VALIDATION_ERROR");
  }
  if (!entityExists(entityType, entityId)) {
    throw new ServiceError("关联记录不存在", 404, "NOT_FOUND");
  }
  const safeColor = VALID_TAG_COLORS.has(color) ? color : "cyan";
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawNames) {
    const clean = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(clean);
    if (normalized.length >= 20) break;
  }

  const now = nowIso();
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM record_tags WHERE entity_type = ? AND entity_id = ?").run(entityType, entityId);
    const findTag = sqlite.prepare("SELECT id FROM tags WHERE name = ? LIMIT 1");
    const insertTag = sqlite.prepare("INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)");
    const linkTag = sqlite.prepare("INSERT OR IGNORE INTO record_tags (entity_type, entity_id, tag_id) VALUES (?, ?, ?)");
    for (const name of normalized) {
      let row = findTag.get(name) as { id: string } | undefined;
      if (!row) {
        const tagId = crypto.randomUUID();
        insertTag.run(tagId, name, safeColor, now);
        row = { id: tagId };
      }
      linkTag.run(entityType, entityId, row.id);
    }
  })();

  return getEntityTags(entityType, entityId);
}

export function deleteTag(id: string): { ok: true; id: string } {
  const row = sqlite.prepare("SELECT id FROM tags WHERE id = ?").get(id) as { id: string } | undefined;
  if (!row) throw new ServiceError("标签不存在", 404, "NOT_FOUND");
  sqlite.prepare("DELETE FROM tags WHERE id = ?").run(id);
  return { ok: true, id: row.id };
}
