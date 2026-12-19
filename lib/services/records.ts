import fs from "node:fs";
import path from "node:path";
import { logActivity } from "@/lib/activity";
import { getAppTimeZone } from "@/lib/app-settings";
import { sqlite } from "@/lib/db";
import { fromDatabase, isRecordType, parentRelationColumns, recordLabels, recordSchemas, recordTables, toDatabase, type RecordType } from "@/lib/records";
import { saveRevision } from "@/lib/revisions";
import { buildRecordSearchBody, deleteSearchIndex, updateSearchIndex } from "@/lib/search";
import { entityExists } from "@/lib/services/links";
import { ServiceError, calendarDateInTimeZone, normalizeDoi, nowIso, resolveSafePath } from "@/lib/utils";

function searchBodyForRecord(data: Record<string, unknown>) {
  return buildRecordSearchBody(data);
}

export function prepareRecordData(type: RecordType, raw: unknown) {
  const parsed = recordSchemas[type].safeParse(raw);
  if (!parsed.success) {
    const details = Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]));
    throw new ServiceError("请检查填写内容", 400, "VALIDATION_ERROR", details);
  }
  const data = { ...parsed.data } as Record<string, unknown>;
  if (type === "papers" || type === "literature") data.doi = normalizeDoi(String(data.doi ?? ""));
  if ((type === "projects" || type === "growth") && data.status === "completed" && !data.completedAt) {
    data.completedAt = calendarDateInTimeZone(new Date(), getAppTimeZone());
  }
  for (const relation of parentRelationColumns[type] ?? []) {
    const parentId = data[relation.field];
    if (typeof parentId === "string" && parentId.length > 0 && !entityExists(relation.targetType, parentId)) {
      throw new ServiceError("关联的上级记录不存在", 400, "INVALID_RELATION", { [relation.field]: "关联记录不存在" });
    }
  }
  return data;
}

export function createRecord(type: RecordType, raw: unknown, actor: "user" | "mcp" = "user") {
  const data = prepareRecordData(type, raw);
  const id = crypto.randomUUID();
  const now = nowIso();
  const values = toDatabase(type, data);
  const columns = ["id", ...Object.keys(values), "created_at", "updated_at"];
  const prefix = actor === "mcp" ? "MCP " : "";
  try {
    sqlite.transaction(() => {
      sqlite.prepare(`INSERT INTO ${recordTables[type]} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`)
        .run(id, ...Object.values(values), now, now);
      updateSearchIndex(type, id, String(data.title), searchBodyForRecord(data));
      logActivity("create", `${prefix}新建${recordLabels[type]}：${data.title}`, type, id);
    })();
  } catch (error) {
    if (String(error).includes("UNIQUE")) throw new ServiceError("编号或 DOI 已存在", 409, "DUPLICATE");
    throw error;
  }
  return fromDatabase(type, sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE id = ?`).get(id) as Record<string, unknown>);
}

export function updateRecord(type: RecordType, id: string, patch: Record<string, unknown>, actor: "user" | "mcp" = "user") {
  const current = sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!current) throw new ServiceError("记录不存在", 404, "NOT_FOUND");
  const currentCamel = fromDatabase(type, current);
  const data = prepareRecordData(type, { ...currentCamel, ...patch });
  const values = toDatabase(type, data);
  const prefix = actor === "mcp" ? "MCP " : "";
  try {
    sqlite.transaction(() => {
      saveRevision(type, id, currentCamel, actor);
      sqlite.prepare(`UPDATE ${recordTables[type]} SET ${Object.keys(values).map((key) => `${key} = ?`).join(",")}, updated_at = ? WHERE id = ?`)
        .run(...Object.values(values), nowIso(), id);
      if (!current.archived_at) {
        updateSearchIndex(type, id, String(data.title), searchBodyForRecord(data));
      }
      logActivity("update", `${prefix}更新${recordLabels[type]}：${data.title}`, type, id);
    })();
  } catch (error) {
    if (String(error).includes("UNIQUE")) throw new ServiceError("编号或 DOI 已存在", 409, "DUPLICATE");
    throw error;
  }
  return fromDatabase(type, sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE id = ?`).get(id) as Record<string, unknown>);
}

export function archiveRecord(type: RecordType, id: string, archived: boolean, actor: "user" | "mcp" = "user") {
  const current = sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!current) throw new ServiceError("记录不存在", 404, "NOT_FOUND");
  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare(`UPDATE ${recordTables[type]} SET archived_at = ?, updated_at = ? WHERE id = ?`)
      .run(archived ? now : null, now, id);
    if (archived) {
      deleteSearchIndex(type, id);
    } else {
      const camel = fromDatabase(type, current);
      updateSearchIndex(type, id, String(current.title), searchBodyForRecord(camel));
    }
    logActivity(archived ? "archive" : "restore", `${prefix}${archived ? "归档" : "恢复"}${recordLabels[type]}：${current.title}`, type, id);
  })();
  return fromDatabase(type, sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE id = ?`).get(id) as Record<string, unknown>);
}

export function restoreRecordRevision(type: RecordType, id: string, revisionId: string, actor: "user" | "mcp" = "user") {
  const rev = sqlite.prepare("SELECT snapshot FROM record_revisions WHERE id = ? AND entity_type = ? AND entity_id = ?")
    .get(revisionId, type, id) as { snapshot: string } | undefined;
  if (!rev) throw new ServiceError("版本记录不存在", 404, "NOT_FOUND");
  let snapshot: Record<string, unknown>;
  try {
    snapshot = JSON.parse(rev.snapshot) as Record<string, unknown>;
  } catch {
    throw new ServiceError("版本快照已损坏", 400, "INVALID_REVISION");
  }
  const { id: _id, createdAt: _c, updatedAt: _u, archivedAt: _a, ...rest } = snapshot;
  return updateRecord(type, id, rest, actor);
}

const childParentNullifiers: Partial<Record<RecordType, { table: string; column: string }[]>> = {
  projects: [
    { table: "research_questions", column: "project_id" },
    { table: "hypotheses", column: "project_id" },
    { table: "experiments", column: "project_id" },
    { table: "findings", column: "project_id" },
    { table: "artifacts", column: "project_id" },
    { table: "research_topics", column: "linked_project_id" },
  ],
  papers: [{ table: "research_topics", column: "linked_paper_id" }],
  questions: [{ table: "hypotheses", column: "question_id" }],
  hypotheses: [{ table: "experiments", column: "hypothesis_id" }],
  experiments: [
    { table: "experiment_runs", column: "experiment_id" },
    { table: "findings", column: "experiment_id" },
    { table: "artifacts", column: "experiment_id" },
  ],
  runs: [
    { table: "findings", column: "run_id" },
    { table: "artifacts", column: "run_id" },
  ],
};

export function removeAttachmentFiles(storageNames: string[]) {
  if (!storageNames.length) return;
  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  for (const storageName of storageNames) {
    const safePath = resolveSafePath(uploadDir, storageName);
    if (safePath) fs.rmSync(safePath, { force: true });
  }
}

export function deleteRecordInTransaction(type: RecordType, id: string, actor: "user" | "mcp" = "user") {
  const row = sqlite.prepare(`SELECT title FROM ${recordTables[type]} WHERE id = ?`).get(id) as { title: string } | undefined;
  if (!row) throw new ServiceError("记录不存在", 404, "NOT_FOUND");
  const files = sqlite.prepare("SELECT storage_name FROM attachments WHERE entity_type = ? AND entity_id = ?").all(type, id) as { storage_name: string }[];
  const deletedFiles = files.map((file) => file.storage_name);
  const childTasks = sqlite.prepare("SELECT id FROM tasks WHERE entity_type = ? AND entity_id = ?").all(type, id) as { id: string }[];
  const prefix = actor === "mcp" ? "MCP " : "";

  for (const task of childTasks) {
    const taskFiles = sqlite.prepare("SELECT storage_name FROM attachments WHERE entity_type = 'tasks' AND entity_id = ?").all(task.id) as { storage_name: string }[];
    for (const file of taskFiles) deletedFiles.push(file.storage_name);
    deleteSearchIndex("tasks", task.id);
    sqlite.prepare("DELETE FROM attachments WHERE entity_type = 'tasks' AND entity_id = ?").run(task.id);
    sqlite.prepare("DELETE FROM record_tags WHERE entity_type = 'tasks' AND entity_id = ?").run(task.id);
    sqlite.prepare("DELETE FROM record_revisions WHERE entity_type = 'tasks' AND entity_id = ?").run(task.id);
    sqlite.prepare("DELETE FROM research_links WHERE (source_type = 'tasks' AND source_id = ?) OR (target_type = 'tasks' AND target_id = ?)").run(task.id, task.id);
    sqlite.prepare("DELETE FROM promotion_evidence_links WHERE entity_type = 'tasks' AND entity_id = ?").run(task.id);
  }
  sqlite.prepare("DELETE FROM tasks WHERE entity_type = ? AND entity_id = ?").run(type, id);
  sqlite.prepare(`DELETE FROM ${recordTables[type]} WHERE id = ?`).run(id);
  sqlite.prepare("DELETE FROM attachments WHERE entity_type = ? AND entity_id = ?").run(type, id);
  sqlite.prepare("DELETE FROM research_links WHERE (source_type = ? AND source_id = ?) OR (target_type = ? AND target_id = ?)").run(type, id, type, id);
  sqlite.prepare("DELETE FROM record_tags WHERE entity_type = ? AND entity_id = ?").run(type, id);
  sqlite.prepare("DELETE FROM record_revisions WHERE entity_type = ? AND entity_id = ?").run(type, id);
  sqlite.prepare("DELETE FROM promotion_evidence_links WHERE entity_type = ? AND entity_id = ?").run(type, id);
  for (const child of childParentNullifiers[type] ?? []) {
    sqlite.prepare(`UPDATE ${child.table} SET ${child.column} = NULL WHERE ${child.column} = ?`).run(id);
  }
  deleteSearchIndex(type, id);
  logActivity("delete", `${prefix}删除${recordLabels[type]}：${row.title}`, type, id);

  return { id, title: row.title, deletedFiles };
}

export function deleteRecordsInTransaction(type: RecordType, ids: string[], actor: "user" | "mcp" = "user") {
  const uniqueIds = [...new Set(ids)];
  const deleted: { id: string; title: string }[] = [];
  const deletedFiles: string[] = [];
  for (const id of uniqueIds) {
    const res = deleteRecordInTransaction(type, id, actor);
    deleted.push({ id: res.id, title: res.title });
    deletedFiles.push(...res.deletedFiles);
  }
  return { deleted, deletedFiles };
}

export function deleteRecord(type: RecordType, id: string, actor: "user" | "mcp" = "user") {
  const res = sqlite.transaction(() => deleteRecordInTransaction(type, id, actor))();
  removeAttachmentFiles(res.deletedFiles);
  return { ok: true, type, id: res.id, title: res.title };
}

export function deleteRecordsBulk(type: RecordType, ids: string[], actor: "user" | "mcp" = "user") {
  const res = sqlite.transaction(() => deleteRecordsInTransaction(type, ids, actor))();
  removeAttachmentFiles(res.deletedFiles);
  return { ok: true, type, count: res.deleted.length, deleted: res.deleted };
}

export function isValidEntityType(type: string): boolean {
  return isRecordType(type) || type === "tasks" || type === "topics" || type === "steps";
}
