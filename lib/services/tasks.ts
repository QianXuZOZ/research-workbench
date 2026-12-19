import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { saveRevision } from "@/lib/revisions";
import { deleteSearchIndex, updateSearchIndex } from "@/lib/search";
import { entityExists, resolveEntityTitle } from "@/lib/services/links";
import { removeAttachmentFiles } from "@/lib/services/records";
import { taskSchema } from "@/lib/tasks";
import { ServiceError, nowIso } from "@/lib/utils";

function rawCamelTask(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    title: String(row.title),
    kind: String(row.kind),
    status: String(row.status),
    priority: String(row.priority),
    dueAt: row.due_at ? String(row.due_at) : null,
    startAt: row.start_at ? String(row.start_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    progress: Number(row.progress ?? 0),
    entityType: row.entity_type ? String(row.entity_type) : null,
    entityId: row.entity_id ? String(row.entity_id) : null,
    notes: row.notes ? String(row.notes) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    archivedAt: row.archived_at ? String(row.archived_at) : null,
  };
}

export function enrichTaskRow(row: Record<string, unknown>): Record<string, unknown> & { id: string; title: string; status: string; priority: string; due_at: string | null; entityTitle: string | null } {
  const entityType = row.entity_type ? String(row.entity_type) : null;
  const entityId = row.entity_id ? String(row.entity_id) : null;
  const linked = entityType && entityId ? resolveEntityTitle(entityType, entityId) : null;
  return {
    ...row,
    id: String(row.id ?? ""),
    title: String(row.title ?? ""),
    status: String(row.status ?? "todo"),
    priority: String(row.priority ?? "medium"),
    due_at: row.due_at ? String(row.due_at) : null,
    entityTitle: linked?.title ?? null,
  };
}

export function createTask(raw: unknown, actor: "user" | "mcp" = "user") {
  const normalized = typeof raw === "object" && raw !== null
    ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, v === "" ? null : v]))
    : raw;
  const parsed = taskSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new ServiceError("请检查任务内容", 400, "VALIDATION_ERROR", Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message])));
  }
  const data = parsed.data;
  if (data.entityType && data.entityId && !entityExists(data.entityType, data.entityId)) {
    throw new ServiceError("关联记录不存在", 400, "INVALID_RELATION", { entityId: "关联记录不存在" });
  }
  const id = crypto.randomUUID();
  const now = nowIso();
  const completedAt = data.status === "done" ? now : null;
  const progress = data.status === "done" ? 100 : data.progress;
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare(
      `INSERT INTO tasks (id,title,kind,status,priority,due_at,start_at,completed_at,progress,entity_type,entity_id,notes,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, data.title, data.kind, data.status, data.priority, data.dueAt || null, data.startAt || null, completedAt, progress, data.entityType || null, data.entityId || null, data.notes || null, now, now);
    updateSearchIndex("tasks", id, data.title, data.notes ?? "");
    logActivity("create", `${prefix}新建${data.kind === "milestone" ? "里程碑" : "任务"}：${data.title}`, "tasks", id);
  })();
  return enrichTaskRow(sqlite.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown>);
}

export function updateTask(id: string, patch: Record<string, unknown>, actor: "user" | "mcp" = "user") {
  const current = sqlite.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!current) throw new ServiceError("任务不存在", 404, "NOT_FOUND");
  const normalizedPatch = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === "" ? null : v]));
  const parsed = taskSchema.safeParse({ ...rawCamelTask(current), ...normalizedPatch });
  if (!parsed.success) {
    throw new ServiceError("请检查任务内容", 400, "VALIDATION_ERROR", Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message])));
  }
  const data = parsed.data;
  if (data.entityType && data.entityId && !entityExists(data.entityType, data.entityId)) {
    throw new ServiceError("关联记录不存在", 400, "INVALID_RELATION", { entityId: "关联记录不存在" });
  }
  const completedAt = data.status === "done" ? String(current.completed_at ?? nowIso()) : null;
  const progress = data.status === "done" ? 100 : data.progress;
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    saveRevision("tasks", id, rawCamelTask(current), actor);
    sqlite.prepare(
      `UPDATE tasks SET title=?,kind=?,status=?,priority=?,due_at=?,start_at=?,completed_at=?,progress=?,entity_type=?,entity_id=?,notes=?,updated_at=? WHERE id=?`,
    ).run(data.title, data.kind, data.status, data.priority, data.dueAt || null, data.startAt || null, completedAt, progress, data.entityType || null, data.entityId || null, data.notes || null, nowIso(), id);
    if (!current.archived_at) updateSearchIndex("tasks", id, data.title, data.notes ?? "");
    logActivity("update", `${prefix}更新任务：${data.title}`, "tasks", id);
  })();
  return enrichTaskRow(sqlite.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown>);
}

export function archiveTask(id: string, archived: boolean, actor: "user" | "mcp" = "user") {
  const current = sqlite.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!current) throw new ServiceError("任务不存在", 404, "NOT_FOUND");
  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare("UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ?")
      .run(archived ? now : null, now, id);
    if (archived) {
      deleteSearchIndex("tasks", id);
    } else {
      updateSearchIndex("tasks", id, String(current.title), current.notes ? String(current.notes) : "");
    }
    logActivity(archived ? "archive" : "restore", `${prefix}${archived ? "归档" : "恢复"}任务：${current.title}`, "tasks", id);
  })();
  return enrichTaskRow(sqlite.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown>);
}

export function restoreTaskRevision(id: string, revisionId: string, actor: "user" | "mcp" = "user") {
  const rev = sqlite.prepare("SELECT snapshot FROM record_revisions WHERE id = ? AND entity_type = 'tasks' AND entity_id = ?")
    .get(revisionId, id) as { snapshot: string } | undefined;
  if (!rev) throw new ServiceError("版本记录不存在", 404, "NOT_FOUND");
  let snapshot: Record<string, unknown>;
  try {
    snapshot = JSON.parse(rev.snapshot) as Record<string, unknown>;
  } catch {
    throw new ServiceError("版本快照已损坏", 400, "INVALID_REVISION");
  }
  const { id: _id, createdAt: _c, updatedAt: _u, archivedAt: _a, completedAt: _done, ...rest } = snapshot;
  return updateTask(id, rest, actor);
}

export function deleteTaskInTransaction(id: string, actor: "user" | "mcp" = "user") {
  const row = sqlite.prepare("SELECT title FROM tasks WHERE id = ?").get(id) as { title: string } | undefined;
  if (!row) throw new ServiceError("任务不存在", 404, "NOT_FOUND");
  const files = sqlite.prepare("SELECT storage_name FROM attachments WHERE entity_type = 'tasks' AND entity_id = ?")
    .all(id) as { storage_name: string }[];
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  deleteSearchIndex("tasks", id);
  sqlite.prepare("DELETE FROM attachments WHERE entity_type = 'tasks' AND entity_id = ?").run(id);
  sqlite.prepare("DELETE FROM record_tags WHERE entity_type = 'tasks' AND entity_id = ?").run(id);
  sqlite.prepare("DELETE FROM record_revisions WHERE entity_type = 'tasks' AND entity_id = ?").run(id);
  sqlite.prepare("DELETE FROM research_links WHERE (source_type = 'tasks' AND source_id = ?) OR (target_type = 'tasks' AND target_id = ?)").run(id, id);
  sqlite.prepare("DELETE FROM promotion_evidence_links WHERE entity_type = 'tasks' AND entity_id = ?").run(id);
  logActivity("delete", `${prefix}删除任务：${row.title}`, "tasks", id);
  return { id, title: row.title, deletedFiles: files.map((file) => file.storage_name) };
}

export function deleteTasksInTransaction(ids: string[], actor: "user" | "mcp" = "user") {
  const uniqueIds = [...new Set(ids)];
  const deleted: { id: string; title: string }[] = [];
  const deletedFiles: string[] = [];
  for (const id of uniqueIds) {
    const res = deleteTaskInTransaction(id, actor);
    deleted.push({ id: res.id, title: res.title });
    deletedFiles.push(...res.deletedFiles);
  }
  return { deleted, deletedFiles };
}

export function deleteTask(id: string, actor: "user" | "mcp" = "user") {
  const res = sqlite.transaction(() => deleteTaskInTransaction(id, actor))();
  removeAttachmentFiles(res.deletedFiles);
  return { ok: true, id: res.id, title: res.title };
}

export function deleteTasksBulk(ids: string[], actor: "user" | "mcp" = "user") {
  const res = sqlite.transaction(() => deleteTasksInTransaction(ids, actor))();
  removeAttachmentFiles(res.deletedFiles);
  return { ok: true, count: res.deleted.length, deleted: res.deleted };
}
