import { sqlite } from "@/lib/db";
import { fromDatabase, parentRelationColumns, recordTables, type RecordType } from "@/lib/records";
import { listRevisions, type RevisionItem } from "@/lib/revisions";
import { resolveEntityTitle } from "@/lib/services/links";
import { escapeLike } from "@/lib/utils";

export type RecordItem = Record<string, unknown> & { id: string; title: string };

export type RecordDetailData = {
  item: Record<string, unknown>;
  tasks: Record<string, unknown>[];
  revisions: RevisionItem[];
  attachments: { id: string; originalName: string; mimeType: string; size: number; label: string | null; createdAt: string }[];
  links: Record<string, unknown>[];
  parentSummaries: Record<string, { id: string; type: RecordType; title: string }>;
  experimentRuns?: Record<string, unknown>[];
};

const relationFields: Partial<Record<RecordType, Record<string, RecordType>>> = {
  questions: { projectId: "projects" },
  hypotheses: { projectId: "projects", questionId: "questions" },
  experiments: { projectId: "projects", hypothesisId: "hypotheses" },
  runs: { experimentId: "experiments" },
  findings: { projectId: "projects", experimentId: "experiments", runId: "runs" },
  artifacts: { projectId: "projects", experimentId: "experiments", runId: "runs" },
};

function attachRelationTitles(type: RecordType, items: RecordItem[]) {
  const fields = relationFields[type];
  if (!fields || !items.length) return items;

  const titleMaps = new Map<string, Map<string, string>>();
  for (const [field, targetType] of Object.entries(fields)) {
    const ids = [...new Set(items.map((item) => item[field]).filter(Boolean).map(String))];
    if (!ids.length) continue;
    const rows = sqlite.prepare(`SELECT id,title FROM ${recordTables[targetType]} WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as { id: string; title: string }[];
    titleMaps.set(field, new Map(rows.map((row) => [row.id, row.title])));
  }

  return items.map((item) => {
    const next = { ...item };
    for (const field of Object.keys(fields)) {
      const id = item[field];
      if (id) next[`${field}Title`] = titleMaps.get(field)?.get(String(id)) ?? null;
    }
    return next;
  });
}

export function listRecordPage(
  type: RecordType,
  options: { query?: string; status?: string; archived?: boolean; limit?: number; offset?: number } = {},
) {
  const query = options.query?.trim() ?? "";
  const status = options.status?.trim() ?? "";
  const archived = options.archived ?? false;
  const limit = Math.min(2000, Math.max(1, Math.trunc(options.limit ?? 100)));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const where: string[] = [archived ? "archived_at IS NOT NULL" : "archived_at IS NULL"];
  const values: unknown[] = [];

  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    where.push("(title LIKE ? ESCAPE '\\' OR COALESCE(notes, '') LIKE ? ESCAPE '\\' OR COALESCE(keywords, '') LIKE ? ESCAPE '\\')");
    values.push(pattern, pattern, pattern);
  }
  if (status && type !== "artifacts") {
    where.push("status = ?");
    values.push(status);
  }

  const totalRow = sqlite.prepare(`SELECT COUNT(*) AS total FROM ${recordTables[type]} WHERE ${where.join(" AND ")}`).get(...values) as { total: number };
  const rows = sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE ${where.join(" AND ")} ORDER BY updated_at DESC LIMIT ? OFFSET ?`)
    .all(...values, limit, offset) as Record<string, unknown>[];

  const items = attachRelationTitles(type, rows.map((row) => fromDatabase(type, row) as RecordItem));
  return { items, count: items.length, total: Number(totalRow.total ?? 0), limit, offset };
}

export function listRecordItems(type: RecordType, options: { query?: string; status?: string; archived?: boolean; limit?: number; offset?: number } = {}) {
  return listRecordPage(type, options).items;
}

export function getRecordDetailData(type: RecordType, id: string): RecordDetailData | null {
  const row = sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;

  const item = fromDatabase(type, row);
  const tasks = sqlite.prepare("SELECT * FROM tasks WHERE entity_type = ? AND entity_id = ? AND archived_at IS NULL ORDER BY due_at IS NULL, due_at")
    .all(type, id) as Record<string, unknown>[];
  const attachments = sqlite.prepare("SELECT id, original_name AS originalName, mime_type AS mimeType, size, label, created_at AS createdAt FROM attachments WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC")
    .all(type, id) as RecordDetailData["attachments"];
  const rawLinks = sqlite.prepare("SELECT * FROM research_links WHERE (source_type = ? AND source_id = ?) OR (target_type = ? AND target_id = ?) ORDER BY created_at DESC")
    .all(type, id, type, id) as Record<string, unknown>[];

  const links = rawLinks.map((link) => {
    const isSource = link.source_type === type && link.source_id === id;
    const otherType = String(isSource ? link.target_type : link.source_type);
    const otherId = String(isSource ? link.target_id : link.source_id);
    const resolved = resolveEntityTitle(otherType, otherId);
    return {
      ...link,
      otherType,
      otherId,
      otherTitle: resolved?.title ?? "记录已删除",
      otherPath: resolved?.path ?? null,
    };
  });

  const parentSummaries: Record<string, { id: string; type: RecordType; title: string }> = {};
  for (const relation of parentRelationColumns[type] ?? []) {
    const parentId = item[relation.field];
    if (typeof parentId === "string" && parentId) {
      const resolved = resolveEntityTitle(relation.targetType, parentId);
      if (resolved) parentSummaries[relation.field] = { id: parentId, type: relation.targetType, title: resolved.title };
    }
  }

  const experimentRuns = type === "experiments"
    ? (sqlite.prepare(
      "SELECT * FROM experiment_runs WHERE experiment_id = ? AND archived_at IS NULL ORDER BY run_at DESC, updated_at DESC LIMIT 50",
    ).all(id) as Record<string, unknown>[]).map((runRow) => fromDatabase("runs", runRow))
    : undefined;

  return {
    item,
    tasks,
    attachments,
    links,
    revisions: listRevisions(type, id, 20),
    parentSummaries,
    ...(experimentRuns ? { experimentRuns } : {}),
  };
}
