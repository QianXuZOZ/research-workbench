import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { isRecordType, recordTables } from "@/lib/records";
import { ServiceError, nowIso } from "@/lib/utils";

export function entityExists(type: string, id: string): boolean {
  if (isRecordType(type)) {
    return Boolean(sqlite.prepare(`SELECT 1 FROM ${recordTables[type]} WHERE id = ?`).get(id));
  }
  if (type === "tasks") {
    return Boolean(sqlite.prepare("SELECT 1 FROM tasks WHERE id = ?").get(id));
  }
  if (type === "topics") {
    return Boolean(sqlite.prepare("SELECT 1 FROM research_topics WHERE id = ?").get(id));
  }
  if (type === "steps") {
    return Boolean(sqlite.prepare("SELECT 1 FROM research_steps WHERE id = ?").get(id));
  }
  return false;
}

export function resolveEntityTitle(type: string, id: string): { title: string; path: string } | null {
  if (isRecordType(type)) {
    const row = sqlite.prepare(`SELECT title FROM ${recordTables[type]} WHERE id = ?`).get(id) as { title: string } | undefined;
    return row ? { title: row.title, path: `/${type}/${id}` } : null;
  }
  if (type === "tasks") {
    const row = sqlite.prepare("SELECT title FROM tasks WHERE id = ?").get(id) as { title: string } | undefined;
    return row ? { title: row.title, path: "/tasks" } : null;
  }
  if (type === "topics") {
    const row = sqlite.prepare("SELECT title FROM research_topics WHERE id = ?").get(id) as { title: string } | undefined;
    return row ? { title: row.title, path: `/explore?topicId=${id}` } : null;
  }
  if (type === "steps") {
    const row = sqlite.prepare("SELECT title FROM research_steps WHERE id = ?").get(id) as { title: string } | undefined;
    return row ? { title: row.title, path: `/explore?stepId=${id}` } : null;
  }
  return null;
}

export function createLink(input: { sourceType: string; sourceId: string; targetType: string; targetId: string; relation?: string }) {
  const relation = (input.relation ?? "related").trim() || "related";
  if (input.sourceType === input.targetType && input.sourceId === input.targetId) {
    throw new ServiceError("记录不能关联自身", 400, "VALIDATION_ERROR");
  }
  if (!entityExists(input.sourceType, input.sourceId) || !entityExists(input.targetType, input.targetId)) {
    throw new ServiceError("关联的源记录或目标记录不存在", 404, "NOT_FOUND");
  }
  const id = crypto.randomUUID();
  try {
    sqlite.prepare("INSERT INTO research_links (id, source_type, source_id, target_type, target_id, relation, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.sourceType, input.sourceId, input.targetType, input.targetId, relation, nowIso());
  } catch (error) {
    if (String(error).includes("UNIQUE")) {
      throw new ServiceError("该关联已存在", 409, "DUPLICATE");
    }
    throw error;
  }
  return { id, sourceType: input.sourceType, sourceId: input.sourceId, targetType: input.targetType, targetId: input.targetId, relation };
}

export function deleteLink(id: string, actor: "user" | "mcp" = "user") {
  const row = sqlite.prepare("SELECT id, source_type, source_id, target_type, target_id, relation FROM research_links WHERE id = ?")
    .get(id) as { id: string; source_type: string; source_id: string; target_type: string; target_id: string; relation: string } | undefined;
  if (!row) {
    throw new ServiceError("关联不存在", 404, "NOT_FOUND");
  }
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM research_links WHERE id = ?").run(id);
    logActivity("delete", `${prefix}删除关联：${row.source_type} → ${row.target_type} (${row.relation})`, row.source_type, row.source_id);
  })();
  return { ok: true, id: row.id };
}
