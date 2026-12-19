import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import {
  STEP_DECISIONS,
  STEP_FEASIBILITIES,
  STEP_STATUSES,
  TOPIC_STATUSES,
  buildTopicOutlineMarkdown,
  type ResearchStep,
  type ResearchTopic,
  type StepContextData,
  type StepDecision,
  type StepFeasibility,
  type StepLink,
  type StepStatus,
  type TopicListItem,
  type TopicStats,
  type TopicStatus,
  type TopicTreeData,
} from "@/lib/explore-types";
import { listRevisions, saveRevision } from "@/lib/revisions";
import { deleteSearchIndex, updateSearchIndex } from "@/lib/search";
import { listAttachments } from "@/lib/services/attachments";
import { entityExists, resolveEntityTitle } from "@/lib/services/links";
import { removeAttachmentFiles } from "@/lib/services/records";
import { ServiceError, escapeLike, nowIso } from "@/lib/utils";

type Row = Record<string, unknown>;

const optionalShortText = (max: number) => z.string().trim().max(max).nullable().optional();
const optionalLongText = (max: number) => z.string().max(max).nullable().optional();
const optionalUuid = z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional());

export const createTopicSchema = z.object({
  title: z.string().trim().min(1, "请输入论文题目").max(300),
  status: z.enum(TOPIC_STATUSES).default("exploring"),
  summary: optionalShortText(5000),
  background: optionalLongText(20000),
  targetVenue: optionalShortText(200),
  keywords: optionalShortText(800),
  notes: optionalLongText(20000),
  linkedPaperId: optionalUuid,
  linkedProjectId: optionalUuid,
});

export const updateTopicSchema = createTopicSchema.partial();

export const createStepInputSchema = z.object({
  title: z.string().trim().min(1, "请输入研究步骤标题").max(300),
  goal: optionalShortText(5000),
  plan: optionalLongText(50000),
  successCriteria: optionalShortText(5000),
  status: z.enum(STEP_STATUSES).default("todo"),
  sortOrder: z.coerce.number().int().min(-10000).max(100000).optional(),
});

export const addChildStepsSchema = z.object({
  topicId: z.string().uuid(),
  parentStepId: optionalUuid,
  steps: z.array(createStepInputSchema).min(1, "至少需要一个步骤").max(30),
});

export const recordStepResultSchema = z.object({
  result: z.string().trim().min(1, "请输入测试结论").max(50000),
  feasibility: z.enum(STEP_FEASIBILITIES),
  feasibilityReason: optionalShortText(5000),
  status: z.enum(STEP_STATUSES).default("done"),
  evidence: optionalLongText(10000),
  decision: z.enum(STEP_DECISIONS).optional(),
  append: z.boolean().optional().default(false),
});

export const updateStepSchema = z.object({
  parentId: optionalUuid,
  sortOrder: z.coerce.number().int().min(-10000).max(100000).optional(),
  title: z.string().trim().min(1, "请输入研究步骤标题").max(300).optional(),
  goal: optionalShortText(5000),
  plan: optionalLongText(50000),
  successCriteria: optionalShortText(5000),
  status: z.enum(STEP_STATUSES).optional(),
  result: optionalLongText(50000),
  feasibility: z.enum(STEP_FEASIBILITIES).optional(),
  feasibilityReason: optionalShortText(5000),
  feasibilityBy: z.enum(["user", "ai"]).nullable().optional(),
  decision: z.enum(STEP_DECISIONS).optional(),
  evidence: optionalLongText(10000),
  inPaperOutline: z.boolean().optional(),
  outlineSection: optionalShortText(200),
});

function placeholders(items: unknown[]) {
  return items.map(() => "?").join(",");
}

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function truncateText(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function rowToTopic(row: Row): ResearchTopic {
  return {
    id: String(row.id),
    title: String(row.title),
    status: String(row.status) as TopicStatus,
    summary: row.summary ? String(row.summary) : null,
    background: row.background ? String(row.background) : null,
    targetVenue: row.target_venue ? String(row.target_venue) : null,
    keywords: row.keywords ? String(row.keywords) : null,
    notes: row.notes ? String(row.notes) : null,
    linkedPaperId: row.linked_paper_id ? String(row.linked_paper_id) : null,
    linkedProjectId: row.linked_project_id ? String(row.linked_project_id) : null,
    linkedPaperTitle: row.linked_paper_title ? String(row.linked_paper_title) : null,
    linkedProjectTitle: row.linked_project_title ? String(row.linked_project_title) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    archivedAt: row.archived_at ? String(row.archived_at) : null,
  };
}

function rowToStep(row: Row, attachmentCount = 0, options?: { compact?: boolean }): ResearchStep {
  const compact = options?.compact ?? false;
  const rawPlan = row.plan ? String(row.plan) : null;
  const rawResult = row.result ? String(row.result) : null;
  const base: ResearchStep = {
    id: String(row.id),
    topicId: String(row.topic_id),
    parentId: row.parent_id ? String(row.parent_id) : null,
    sortOrder: Number(row.sort_order ?? 0),
    title: String(row.title),
    goal: compact ? truncateText(row.goal ? String(row.goal) : null, 240) : (row.goal ? String(row.goal) : null),
    status: String(row.status) as StepStatus,
    feasibility: String(row.feasibility) as StepFeasibility,
    feasibilityReason: compact
      ? truncateText(row.feasibility_reason ? String(row.feasibility_reason) : null, 240)
      : (row.feasibility_reason ? String(row.feasibility_reason) : null),
    feasibilityBy: row.feasibility_by === "ai" || row.feasibility_by === "user" ? row.feasibility_by : null,
    decision: String(row.decision) as StepDecision,
    inPaperOutline: Boolean(Number(row.in_paper_outline ?? 0)),
    outlineSection: row.outline_section ? String(row.outline_section) : null,
    createdBy: row.created_by === "ai" ? "ai" : "user",
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    attachmentCount,
    hasPlan: Boolean(rawPlan && rawPlan.trim().length > 0),
    hasResult: Boolean(rawResult && rawResult.trim().length > 0),
  };
  if (!compact) {
    base.plan = rawPlan;
    base.successCriteria = row.success_criteria ? String(row.success_criteria) : null;
    base.result = rawResult;
    base.evidence = row.evidence ? String(row.evidence) : null;
  }
  return base;
}

function emptyStats(): TopicStats {
  return { total: 0, high: 0, medium: 0, low: 0, rejected: 0, unknown: 0, done: 0, pruned: 0, inOutline: 0 };
}

function computeStatsFromSteps(steps: { feasibility: string; status: string; decision: string; inPaperOutline: boolean }[]): TopicStats {
  const stats = emptyStats();
  stats.total = steps.length;
  for (const step of steps) {
    if (step.feasibility === "high") stats.high += 1;
    else if (step.feasibility === "medium") stats.medium += 1;
    else if (step.feasibility === "low") stats.low += 1;
    else if (step.feasibility === "rejected") stats.rejected += 1;
    else stats.unknown += 1;
    if (step.status === "done") stats.done += 1;
    if (step.decision === "prune") stats.pruned += 1;
    if (step.inPaperOutline) stats.inOutline += 1;
  }
  return stats;
}

function topicSearchBody(topic: { summary?: string | null; background?: string | null; targetVenue?: string | null; keywords?: string | null; notes?: string | null }) {
  return [topic.summary, topic.background, topic.targetVenue, topic.keywords, topic.notes].filter(Boolean).join(" ");
}

function stepSearchBody(step: { goal?: string | null; plan?: string | null; successCriteria?: string | null; result?: string | null; feasibilityReason?: string | null; evidence?: string | null }) {
  return [step.goal, step.plan, step.successCriteria, step.result, step.feasibilityReason, step.evidence].filter(Boolean).join(" ");
}

function validateTopicLinks(linkedPaperId: string | null | undefined, linkedProjectId: string | null | undefined) {
  if (linkedPaperId && !entityExists("papers", linkedPaperId)) {
    throw new ServiceError("关联的论文成果不存在", 400, "INVALID_RELATION", { linkedPaperId: "论文不存在" });
  }
  if (linkedProjectId && !entityExists("projects", linkedProjectId)) {
    throw new ServiceError("关联的研究项目不存在", 400, "INVALID_RELATION", { linkedProjectId: "项目不存在" });
  }
}

function validateZod<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]));
    throw new ServiceError("请检查填写内容", 400, "VALIDATION_ERROR", details);
  }
  return parsed.data;
}

export function resolveTopicIdForStep(stepId: string): string | null {
  const row = sqlite.prepare("SELECT topic_id FROM research_steps WHERE id = ?").get(stepId) as { topic_id: string } | undefined;
  return row ? row.topic_id : null;
}

export function listTopics(options?: { status?: string; archived?: boolean; query?: string }): TopicListItem[] {
  const where: string[] = [options?.archived ? "t.archived_at IS NOT NULL" : "t.archived_at IS NULL"];
  const params: unknown[] = [];
  if (options?.status && TOPIC_STATUSES.includes(options.status as TopicStatus)) {
    where.push("t.status = ?");
    params.push(options.status);
  }
  if (options?.query && options.query.trim()) {
    const like = `%${escapeLike(options.query.trim())}%`;
    where.push("(t.title LIKE ? ESCAPE '\\' OR COALESCE(t.summary,'') LIKE ? ESCAPE '\\' OR COALESCE(t.keywords,'') LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }

  const rows = sqlite.prepare(
    `SELECT t.*, p.title AS linked_paper_title, pr.title AS linked_project_title
     FROM research_topics t
     LEFT JOIN papers p ON p.id = t.linked_paper_id AND p.archived_at IS NULL
     LEFT JOIN projects pr ON pr.id = t.linked_project_id AND pr.archived_at IS NULL
     WHERE ${where.join(" AND ")}
     ORDER BY t.updated_at DESC`,
  ).all(...params) as Row[];

  const topicIds = rows.map((row) => String(row.id));
  const statsMap = new Map<string, TopicStats>();
  if (topicIds.length > 0) {
    const aggRows = sqlite.prepare(
      `SELECT topic_id,
         COUNT(*) AS total,
         SUM(CASE WHEN feasibility='high' THEN 1 ELSE 0 END) AS high,
         SUM(CASE WHEN feasibility='medium' THEN 1 ELSE 0 END) AS medium,
         SUM(CASE WHEN feasibility='low' THEN 1 ELSE 0 END) AS low,
         SUM(CASE WHEN feasibility='rejected' THEN 1 ELSE 0 END) AS rejected,
         SUM(CASE WHEN feasibility='unknown' THEN 1 ELSE 0 END) AS unknown,
         SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
         SUM(CASE WHEN decision='prune' THEN 1 ELSE 0 END) AS pruned,
         SUM(CASE WHEN in_paper_outline=1 THEN 1 ELSE 0 END) AS in_outline
       FROM research_steps
       WHERE topic_id IN (${placeholders(topicIds)})
       GROUP BY topic_id`,
    ).all(...topicIds) as Row[];

    for (const agg of aggRows) {
      statsMap.set(String(agg.topic_id), {
        total: Number(agg.total ?? 0),
        high: Number(agg.high ?? 0),
        medium: Number(agg.medium ?? 0),
        low: Number(agg.low ?? 0),
        rejected: Number(agg.rejected ?? 0),
        unknown: Number(agg.unknown ?? 0),
        done: Number(agg.done ?? 0),
        pruned: Number(agg.pruned ?? 0),
        inOutline: Number(agg.in_outline ?? 0),
      });
    }
  }

  return rows.map((row) => {
    const topic = rowToTopic(row);
    return {
      ...topic,
      stats: statsMap.get(topic.id) ?? emptyStats(),
    };
  });
}

export function getTopicTree(
  topicId: string,
  options?: { includeContent?: boolean; includePruned?: boolean },
): TopicTreeData {
  const includeContent = options?.includeContent ?? true;
  const includePruned = options?.includePruned ?? true;

  const topicRow = sqlite.prepare(
    `SELECT t.*, p.title AS linked_paper_title, pr.title AS linked_project_title
     FROM research_topics t
     LEFT JOIN papers p ON p.id = t.linked_paper_id AND p.archived_at IS NULL
     LEFT JOIN projects pr ON pr.id = t.linked_project_id AND pr.archived_at IS NULL
     WHERE t.id = ?`,
  ).get(topicId) as Row | undefined;
  if (!topicRow) throw new ServiceError("论文探索题目不存在", 404, "NOT_FOUND");

  const stepRows = sqlite.prepare(
    "SELECT * FROM research_steps WHERE topic_id = ? ORDER BY sort_order ASC, created_at ASC",
  ).all(topicId) as Row[];

  const stepIds = stepRows.map((row) => String(row.id));
  const attCounts = new Map<string, number>();
  if (stepIds.length > 0) {
    const countRows = sqlite.prepare(
      `SELECT entity_id, COUNT(*) AS cnt FROM attachments WHERE entity_type = 'steps' AND entity_id IN (${placeholders(stepIds)}) GROUP BY entity_id`,
    ).all(...stepIds) as { entity_id: string; cnt: number }[];
    for (const r of countRows) attCounts.set(r.entity_id, Number(r.cnt));
  }

  const allSteps = stepRows.map((row) => rowToStep(row, attCounts.get(String(row.id)) ?? 0, { compact: !includeContent }));
  const summary = computeStatsFromSteps(allSteps);

  let visibleSteps = allSteps;
  if (!includePruned) {
    const childrenByParent = new Map<string | null, ResearchStep[]>();
    for (const step of allSteps) {
      const list = childrenByParent.get(step.parentId) ?? [];
      list.push(step);
      childrenByParent.set(step.parentId, list);
    }
    const excluded = new Set<string>();
    const markExcludedSubtree = (rootId: string) => {
      const queue = [rootId];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (excluded.has(current)) continue;
        excluded.add(current);
        for (const child of childrenByParent.get(current) ?? []) {
          queue.push(child.id);
        }
      }
    };
    for (const step of allSteps) {
      if (step.decision === "prune") markExcludedSubtree(step.id);
    }
    visibleSteps = allSteps.filter((step) => !excluded.has(step.id));
  }

  const visibleIdSet = new Set(visibleSteps.map((s) => s.id));
  const links: StepLink[] = [];
  if (visibleSteps.length > 0) {
    const visibleIds = [...visibleIdSet];
    const linkRows = sqlite.prepare(
      `SELECT id, source_type AS sourceType, source_id AS sourceId, target_type AS targetType, target_id AS targetId, relation, created_at AS createdAt
       FROM research_links
       WHERE source_type = 'steps' AND target_type = 'steps'
         AND source_id IN (${placeholders(visibleIds)}) AND target_id IN (${placeholders(visibleIds)})
       ORDER BY created_at DESC`,
    ).all(...visibleIds, ...visibleIds) as StepLink[];
    links.push(...linkRows);
  }

  return {
    topic: {
      ...rowToTopic(topicRow),
      attachments: listAttachments("topics", topicId),
    },
    steps: visibleSteps,
    links,
    summary,
  };
}

export function createTopic(raw: unknown, actor: "user" | "mcp" = "user"): ResearchTopic {
  const data = validateZod(createTopicSchema, raw);
  validateTopicLinks(data.linkedPaperId, data.linkedProjectId);
  const id = crypto.randomUUID();
  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";

  sqlite.transaction(() => {
    sqlite.prepare(
      `INSERT INTO research_topics (id, title, status, summary, background, target_venue, keywords, notes, linked_paper_id, linked_project_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      data.title,
      data.status,
      normalizeNullableString(data.summary),
      data.background?.trim() ? data.background : null,
      normalizeNullableString(data.targetVenue),
      normalizeNullableString(data.keywords),
      data.notes?.trim() ? data.notes : null,
      data.linkedPaperId ?? null,
      data.linkedProjectId ?? null,
      now,
      now,
    );
    updateSearchIndex("topics", id, data.title, topicSearchBody(data));
    logActivity("create", `${prefix}新建论文题目：${data.title}`, "topics", id);
  })();

  return rowToTopic(
    sqlite.prepare(
      `SELECT t.*, p.title AS linked_paper_title, pr.title AS linked_project_title
       FROM research_topics t
       LEFT JOIN papers p ON p.id = t.linked_paper_id AND p.archived_at IS NULL
       LEFT JOIN projects pr ON pr.id = t.linked_project_id AND pr.archived_at IS NULL
       WHERE t.id = ?`,
    ).get(id) as Row,
  );
}

export function updateTopic(id: string, rawPatch: unknown, actor: "user" | "mcp" = "user"): ResearchTopic {
  const currentRow = sqlite.prepare("SELECT * FROM research_topics WHERE id = ?").get(id) as Row | undefined;
  if (!currentRow) throw new ServiceError("论文探索题目不存在", 404, "NOT_FOUND");
  const current = rowToTopic(currentRow);
  const patch = validateZod(updateTopicSchema, rawPatch);
  const merged = {
    title: patch.title ?? current.title,
    status: patch.status ?? current.status,
    summary: patch.summary !== undefined ? normalizeNullableString(patch.summary) : current.summary,
    background: patch.background !== undefined ? (patch.background?.trim() ? patch.background : null) : current.background,
    targetVenue: patch.targetVenue !== undefined ? normalizeNullableString(patch.targetVenue) : current.targetVenue,
    keywords: patch.keywords !== undefined ? normalizeNullableString(patch.keywords) : current.keywords,
    notes: patch.notes !== undefined ? (patch.notes?.trim() ? patch.notes : null) : current.notes,
    linkedPaperId: patch.linkedPaperId !== undefined ? patch.linkedPaperId : current.linkedPaperId,
    linkedProjectId: patch.linkedProjectId !== undefined ? patch.linkedProjectId : current.linkedProjectId,
  };
  validateTopicLinks(merged.linkedPaperId, merged.linkedProjectId);

  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    saveRevision("topics", id, current, actor);
    sqlite.prepare(
      `UPDATE research_topics
       SET title = ?, status = ?, summary = ?, background = ?, target_venue = ?, keywords = ?, notes = ?, linked_paper_id = ?, linked_project_id = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      merged.title,
      merged.status,
      merged.summary,
      merged.background,
      merged.targetVenue,
      merged.keywords,
      merged.notes,
      merged.linkedPaperId ?? null,
      merged.linkedProjectId ?? null,
      now,
      id,
    );
    if (!current.archivedAt) {
      updateSearchIndex("topics", id, merged.title, topicSearchBody(merged));
    }
    logActivity("update", `${prefix}更新论文题目：${merged.title}`, "topics", id);
  })();

  return rowToTopic(
    sqlite.prepare(
      `SELECT t.*, p.title AS linked_paper_title, pr.title AS linked_project_title
       FROM research_topics t
       LEFT JOIN papers p ON p.id = t.linked_paper_id AND p.archived_at IS NULL
       LEFT JOIN projects pr ON pr.id = t.linked_project_id AND pr.archived_at IS NULL
       WHERE t.id = ?`,
    ).get(id) as Row,
  );
}

export function archiveTopic(id: string, archived: boolean, actor: "user" | "mcp" = "user"): ResearchTopic {
  const currentRow = sqlite.prepare("SELECT * FROM research_topics WHERE id = ?").get(id) as Row | undefined;
  if (!currentRow) throw new ServiceError("论文探索题目不存在", 404, "NOT_FOUND");
  const current = rowToTopic(currentRow);
  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";
  const steps = sqlite.prepare("SELECT * FROM research_steps WHERE topic_id = ?").all(id) as Row[];

  sqlite.transaction(() => {
    sqlite.prepare("UPDATE research_topics SET archived_at = ?, updated_at = ? WHERE id = ?")
      .run(archived ? now : null, now, id);
    if (archived) {
      deleteSearchIndex("topics", id);
      for (const s of steps) deleteSearchIndex("steps", String(s.id));
    } else {
      updateSearchIndex("topics", id, current.title, topicSearchBody(current));
      for (const s of steps) {
        const step = rowToStep(s);
        updateSearchIndex("steps", step.id, step.title, stepSearchBody(step));
      }
    }
    logActivity(archived ? "archive" : "restore", `${prefix}${archived ? "归档" : "恢复"}论文题目：${current.title}`, "topics", id);
  })();

  return rowToTopic(sqlite.prepare("SELECT * FROM research_topics WHERE id = ?").get(id) as Row);
}

function cleanupEntityAttachmentsAndRelations(entityType: string, entityIds: string[], deletedFiles: string[]) {
  if (!entityIds.length) return;
  const idsPlaceholder = placeholders(entityIds);
  const files = sqlite.prepare(
    `SELECT storage_name FROM attachments WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`,
  ).all(entityType, ...entityIds) as { storage_name: string }[];
  for (const file of files) deletedFiles.push(file.storage_name);

  const childTasks = sqlite.prepare(
    `SELECT id FROM tasks WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`,
  ).all(entityType, ...entityIds) as { id: string }[];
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
  sqlite.prepare(`DELETE FROM tasks WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`).run(entityType, ...entityIds);
  sqlite.prepare(`DELETE FROM attachments WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`).run(entityType, ...entityIds);
  sqlite.prepare(
    `DELETE FROM research_links WHERE (source_type = ? AND source_id IN (${idsPlaceholder})) OR (target_type = ? AND target_id IN (${idsPlaceholder}))`,
  ).run(entityType, ...entityIds, entityType, ...entityIds);
  sqlite.prepare(`DELETE FROM record_tags WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`).run(entityType, ...entityIds);
  sqlite.prepare(`DELETE FROM record_revisions WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`).run(entityType, ...entityIds);
  sqlite.prepare(`DELETE FROM promotion_evidence_links WHERE entity_type = ? AND entity_id IN (${idsPlaceholder})`).run(entityType, ...entityIds);
  for (const entityId of entityIds) deleteSearchIndex(entityType, entityId);
}

export function deleteTopic(id: string, actor: "user" | "mcp" = "user") {
  const row = sqlite.prepare("SELECT title FROM research_topics WHERE id = ?").get(id) as { title: string } | undefined;
  if (!row) throw new ServiceError("论文探索题目不存在", 404, "NOT_FOUND");
  const stepIds = (sqlite.prepare("SELECT id FROM research_steps WHERE topic_id = ?").all(id) as { id: string }[]).map((r) => r.id);
  const deletedFiles: string[] = [];
  const prefix = actor === "mcp" ? "MCP " : "";

  sqlite.transaction(() => {
    cleanupEntityAttachmentsAndRelations("steps", stepIds, deletedFiles);
    cleanupEntityAttachmentsAndRelations("topics", [id], deletedFiles);
    sqlite.prepare("DELETE FROM research_topics WHERE id = ?").run(id);
    logActivity("delete", `${prefix}删除论文题目：${row.title}`, "topics", id);
  })();

  removeAttachmentFiles(deletedFiles);
  return { ok: true, id, title: row.title, deletedStepCount: stepIds.length };
}

export function getStepContext(stepId: string): StepContextData {
  const stepRow = sqlite.prepare("SELECT * FROM research_steps WHERE id = ?").get(stepId) as Row | undefined;
  if (!stepRow) throw new ServiceError("研究步骤不存在", 404, "NOT_FOUND");

  const topicRow = sqlite.prepare("SELECT id, title, status, target_venue, summary FROM research_topics WHERE id = ?")
    .get(String(stepRow.topic_id)) as Row | undefined;
  if (!topicRow) throw new ServiceError("所属论文探索题目不存在", 404, "NOT_FOUND");

  const allTopicSteps = sqlite.prepare(
    "SELECT * FROM research_steps WHERE topic_id = ? ORDER BY sort_order ASC, created_at ASC",
  ).all(String(stepRow.topic_id)) as Row[];
  const byId = new Map<string, ResearchStep>();
  for (const r of allTopicSteps) {
    const s = rowToStep(r);
    byId.set(s.id, s);
  }

  const currentStep = byId.get(stepId)!;
  const ancestors: StepContextData["ancestors"] = [];
  const visited = new Set<string>([stepId]);
  let cursor = currentStep.parentId;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const parent = byId.get(cursor);
    if (!parent) break;
    ancestors.push({
      id: parent.id,
      title: parent.title,
      goal: parent.goal,
      feasibility: parent.feasibility,
      decision: parent.decision,
      status: parent.status,
      result: truncateText(parent.result, 1200),
    });
    cursor = parent.parentId;
  }
  ancestors.reverse();

  const siblings = [...byId.values()]
    .filter((s) => s.parentId === currentStep.parentId && s.id !== stepId)
    .map((s) => ({
      id: s.id,
      title: s.title,
      goal: s.goal,
      status: s.status,
      feasibility: s.feasibility,
      feasibilityReason: s.feasibilityReason,
      decision: s.decision,
      result: truncateText(s.result, 800),
    }));

  const children = [...byId.values()].filter((s) => s.parentId === stepId);

  const rejectedLessons = [...byId.values()]
    .filter((s) => s.id !== stepId && (s.feasibility === "low" || s.feasibility === "rejected" || s.decision === "prune"))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 20)
    .map((s) => ({
      id: s.id,
      title: s.title,
      parentId: s.parentId,
      feasibility: s.feasibility,
      decision: s.decision,
      feasibilityReason: s.feasibilityReason,
      resultSnippet: truncateText(s.result, 320),
    }));

  const attachments = listAttachments("steps", stepId);
  const rawLinks = sqlite.prepare(
    `SELECT id, source_type AS sourceType, source_id AS sourceId, target_type AS targetType, target_id AS targetId, relation, created_at AS createdAt
     FROM research_links
     WHERE (source_type = 'steps' AND source_id = ?) OR (target_type = 'steps' AND target_id = ?)
     ORDER BY created_at DESC`,
  ).all(stepId, stepId) as StepLink[];

  const links: StepLink[] = rawLinks.map((link) => {
    const outgoing = link.sourceType === "steps" && link.sourceId === stepId;
    const otherType = outgoing ? link.targetType : link.sourceType;
    const otherId = outgoing ? link.targetId : link.sourceId;
    const resolved = resolveEntityTitle(otherType, otherId);
    return {
      ...link,
      direction: outgoing ? "outgoing" : "incoming",
      other: {
        type: otherType,
        id: otherId,
        title: resolved?.title ?? "关联记录",
        path: resolved?.path ?? null,
      },
    };
  });

  const revisions = listRevisions("steps", stepId, 20);

  return {
    topic: {
      id: String(topicRow.id),
      title: String(topicRow.title),
      status: String(topicRow.status) as TopicStatus,
      targetVenue: topicRow.target_venue ? String(topicRow.target_venue) : null,
      summary: topicRow.summary ? String(topicRow.summary) : null,
    },
    step: { ...currentStep, attachmentCount: attachments.length },
    ancestors,
    siblings,
    children,
    rejectedLessons,
    attachments,
    links,
    revisions,
  };
}

export function addChildSteps(
  raw: unknown,
  actor: "user" | "mcp" = "user",
): { topicId: string; parentStepId: string | null; items: ResearchStep[] } {
  const input = validateZod(addChildStepsSchema, raw);
  const topicRow = sqlite.prepare("SELECT id, archived_at FROM research_topics WHERE id = ?")
    .get(input.topicId) as { id: string; archived_at: string | null } | undefined;
  if (!topicRow) throw new ServiceError("论文探索题目不存在", 404, "NOT_FOUND");

  const parentId = input.parentStepId ?? null;
  if (parentId) {
    const parentRow = sqlite.prepare("SELECT id, topic_id FROM research_steps WHERE id = ?")
      .get(parentId) as { id: string; topic_id: string } | undefined;
    if (!parentRow) throw new ServiceError("父步骤不存在", 404, "NOT_FOUND");
    if (parentRow.topic_id !== input.topicId) {
      throw new ServiceError("父步骤不属于当前论文题目", 400, "VALIDATION_ERROR");
    }
  }

  const maxRow = (parentId
    ? sqlite.prepare("SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM research_steps WHERE topic_id = ? AND parent_id = ?").get(input.topicId, parentId)
    : sqlite.prepare("SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM research_steps WHERE topic_id = ? AND parent_id IS NULL").get(input.topicId)
  ) as { maxOrder: number };

  let nextOrder = Number(maxRow?.maxOrder ?? -1) + 1;
  const now = nowIso();
  const createdBy = actor === "mcp" ? "ai" : "user";
  const prefix = actor === "mcp" ? "MCP " : "";
  const createdIds: string[] = [];

  sqlite.transaction(() => {
    const insertStmt = sqlite.prepare(
      `INSERT INTO research_steps (
         id, topic_id, parent_id, sort_order, title, goal, plan, success_criteria,
         status, feasibility, decision, in_paper_outline, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', 'pending', 0, ?, ?, ?)`,
    );
    for (const item of input.steps) {
      const id = crypto.randomUUID();
      const sortOrder = item.sortOrder ?? nextOrder++;
      const goal = normalizeNullableString(item.goal);
      const plan = item.plan?.trim() ? item.plan : null;
      const successCriteria = normalizeNullableString(item.successCriteria);
      insertStmt.run(
        id,
        input.topicId,
        parentId,
        sortOrder,
        item.title,
        goal,
        plan,
        successCriteria,
        item.status,
        createdBy,
        now,
        now,
      );
      if (!topicRow.archived_at) {
        updateSearchIndex("steps", id, item.title, stepSearchBody({ goal, plan, successCriteria }));
      }
      createdIds.push(id);
    }
    sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, input.topicId);
    const label = input.steps.length === 1 ? input.steps[0].title : `${input.steps.length} 个并行步骤`;
    logActivity("create", `${prefix}新增研究步骤：${label}`, "topics", input.topicId);
  })();

  const createdRows = sqlite.prepare(
    `SELECT * FROM research_steps WHERE id IN (${placeholders(createdIds)}) ORDER BY sort_order ASC, created_at ASC`,
  ).all(...createdIds) as Row[];
  return {
    topicId: input.topicId,
    parentStepId: parentId,
    items: createdRows.map((row) => rowToStep(row)),
  };
}

export function updateStep(stepId: string, rawPatch: unknown, actor: "user" | "mcp" = "user"): ResearchStep {
  const currentRow = sqlite.prepare("SELECT * FROM research_steps WHERE id = ?").get(stepId) as Row | undefined;
  if (!currentRow) throw new ServiceError("研究步骤不存在", 404, "NOT_FOUND");
  const current = rowToStep(currentRow);
  const topicRow = sqlite.prepare("SELECT id, archived_at FROM research_topics WHERE id = ?")
    .get(current.topicId) as { id: string; archived_at: string | null } | undefined;

  const patch = validateZod(updateStepSchema, rawPatch);

  let nextParentId = current.parentId;
  if (patch.parentId !== undefined) {
    nextParentId = patch.parentId ?? null;
    if (nextParentId === stepId) {
      throw new ServiceError("不能将步骤移动到自身下", 400, "VALIDATION_ERROR");
    }
    if (nextParentId) {
      const targetParent = sqlite.prepare("SELECT id, topic_id, parent_id FROM research_steps WHERE id = ?")
        .get(nextParentId) as { id: string; topic_id: string; parent_id: string | null } | undefined;
      if (!targetParent) throw new ServiceError("目标父步骤不存在", 404, "NOT_FOUND");
      if (targetParent.topic_id !== current.topicId) {
        throw new ServiceError("目标父步骤不属于同一论文题目", 400, "VALIDATION_ERROR");
      }
      // Walk up from targetParent to ensure no cycle is introduced.
      const seen = new Set<string>([targetParent.id]);
      let cursor = targetParent.parent_id;
      while (cursor) {
        if (cursor === stepId) {
          throw new ServiceError("不能将步骤移动到自身或子步骤下", 400, "VALIDATION_ERROR");
        }
        if (seen.has(cursor)) break;
        seen.add(cursor);
        const anc = sqlite.prepare("SELECT parent_id FROM research_steps WHERE id = ?").get(cursor) as { parent_id: string | null } | undefined;
        cursor = anc?.parent_id ?? null;
      }
    }
  }

  const nextFeasibility = patch.feasibility ?? current.feasibility;
  let nextFeasibilityBy = current.feasibilityBy;
  if (patch.feasibilityBy !== undefined) {
    nextFeasibilityBy = patch.feasibilityBy;
  } else if (patch.feasibility !== undefined && patch.feasibility !== current.feasibility) {
    nextFeasibilityBy = nextFeasibility === "unknown" ? null : (actor === "mcp" ? "ai" : "user");
  }

  const merged = {
    parentId: nextParentId,
    sortOrder: patch.sortOrder ?? current.sortOrder,
    title: patch.title ?? current.title,
    goal: patch.goal !== undefined ? normalizeNullableString(patch.goal) : current.goal,
    plan: patch.plan !== undefined ? (patch.plan?.trim() ? patch.plan : null) : (current.plan ?? null),
    successCriteria: patch.successCriteria !== undefined ? normalizeNullableString(patch.successCriteria) : (current.successCriteria ?? null),
    status: patch.status ?? current.status,
    result: patch.result !== undefined ? (patch.result?.trim() ? patch.result : null) : (current.result ?? null),
    feasibility: nextFeasibility,
    feasibilityReason: patch.feasibilityReason !== undefined ? normalizeNullableString(patch.feasibilityReason) : current.feasibilityReason,
    feasibilityBy: nextFeasibilityBy,
    decision: patch.decision ?? current.decision,
    evidence: patch.evidence !== undefined ? (patch.evidence?.trim() ? patch.evidence : null) : (current.evidence ?? null),
    inPaperOutline: patch.inPaperOutline ?? current.inPaperOutline,
    outlineSection: patch.outlineSection !== undefined ? normalizeNullableString(patch.outlineSection) : current.outlineSection,
  };

  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    saveRevision("steps", stepId, current, actor);
    sqlite.prepare(
      `UPDATE research_steps
       SET parent_id = ?, sort_order = ?, title = ?, goal = ?, plan = ?, success_criteria = ?,
           status = ?, result = ?, feasibility = ?, feasibility_reason = ?, feasibility_by = ?,
           decision = ?, evidence = ?, in_paper_outline = ?, outline_section = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      merged.parentId,
      merged.sortOrder,
      merged.title,
      merged.goal,
      merged.plan,
      merged.successCriteria,
      merged.status,
      merged.result,
      merged.feasibility,
      merged.feasibilityReason,
      merged.feasibilityBy,
      merged.decision,
      merged.evidence,
      merged.inPaperOutline ? 1 : 0,
      merged.outlineSection,
      now,
      stepId,
    );
    sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, current.topicId);
    if (topicRow && !topicRow.archived_at) {
      updateSearchIndex("steps", stepId, merged.title, stepSearchBody(merged));
    }
    logActivity("update", `${prefix}更新研究步骤：${merged.title}`, "steps", stepId);
  })();

  const attCount = (sqlite.prepare("SELECT COUNT(*) AS cnt FROM attachments WHERE entity_type = 'steps' AND entity_id = ?").get(stepId) as { cnt: number }).cnt;
  return rowToStep(sqlite.prepare("SELECT * FROM research_steps WHERE id = ?").get(stepId) as Row, Number(attCount));
}

export function recordStepResult(stepId: string, rawInput: unknown, actor: "user" | "mcp" = "user") {
  const input = validateZod(recordStepResultSchema, rawInput);
  const currentRow = sqlite.prepare("SELECT * FROM research_steps WHERE id = ?").get(stepId) as Row | undefined;
  if (!currentRow) throw new ServiceError("研究步骤不存在", 404, "NOT_FOUND");
  const existingResult = currentRow.result ? String(currentRow.result) : "";
  const nextResult = input.append && existingResult.trim()
    ? `${existingResult.trim()}\n\n---\n\n${input.result}`
    : input.result;

  const updated = updateStep(
    stepId,
    {
      result: nextResult,
      status: input.status,
      feasibility: input.feasibility,
      feasibilityBy: input.feasibility === "unknown" ? null : (actor === "mcp" ? "ai" : "user"),
      ...(input.feasibilityReason !== undefined ? { feasibilityReason: input.feasibilityReason } : {}),
      ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
      ...(input.decision !== undefined ? { decision: input.decision } : {}),
    },
    actor,
  );
  return { item: updated, attachments: listAttachments("steps", stepId) };
}

export function deleteStep(
  stepId: string,
  options?: { cascade?: boolean },
  actor: "user" | "mcp" = "user",
) {
  const row = sqlite.prepare("SELECT id, topic_id, parent_id, title FROM research_steps WHERE id = ?")
    .get(stepId) as { id: string; topic_id: string; parent_id: string | null; title: string } | undefined;
  if (!row) throw new ServiceError("研究步骤不存在", 404, "NOT_FOUND");

  const cascade = options?.cascade ?? false;
  const allSteps = sqlite.prepare("SELECT id, parent_id FROM research_steps WHERE topic_id = ?").all(row.topic_id) as { id: string; parent_id: string | null }[];
  const childrenMap = new Map<string, string[]>();
  for (const s of allSteps) {
    if (!s.parent_id) continue;
    const list = childrenMap.get(s.parent_id) ?? [];
    list.push(s.id);
    childrenMap.set(s.parent_id, list);
  }

  let deletedIds: string[] = [stepId];
  if (cascade) {
    const collected: string[] = [];
    const seen = new Set<string>();
    const queue = [stepId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      collected.push(current);
      for (const childId of childrenMap.get(current) ?? []) {
        queue.push(childId);
      }
    }
    deletedIds = collected;
  }

  const directChildren = childrenMap.get(stepId) ?? [];
  const promotedCount = cascade ? 0 : directChildren.length;
  const deletedFiles: string[] = [];
  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";

  sqlite.transaction(() => {
    if (!cascade && directChildren.length > 0) {
      sqlite.prepare("UPDATE research_steps SET parent_id = ?, updated_at = ? WHERE parent_id = ?")
        .run(row.parent_id, now, stepId);
    }
    cleanupEntityAttachmentsAndRelations("steps", deletedIds, deletedFiles);
    sqlite.prepare(`DELETE FROM research_steps WHERE id IN (${placeholders(deletedIds)})`).run(...deletedIds);
    sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, row.topic_id);
    logActivity("delete", `${prefix}删除研究步骤：${row.title}`, "topics", row.topic_id);
  })();

  removeAttachmentFiles(deletedFiles);
  return { ok: true, id: stepId, topicId: row.topic_id, deletedIds, promotedCount };
}

export function restoreTopicRevision(id: string, revisionId: string, actor: "user" | "mcp" = "user"): ResearchTopic {
  const rev = sqlite.prepare("SELECT snapshot FROM record_revisions WHERE id = ? AND entity_type = 'topics' AND entity_id = ?")
    .get(revisionId, id) as { snapshot: string } | undefined;
  if (!rev) throw new ServiceError("版本记录不存在", 404, "NOT_FOUND");
  let snapshot: Record<string, unknown>;
  try {
    snapshot = JSON.parse(rev.snapshot) as Record<string, unknown>;
  } catch {
    throw new ServiceError("版本快照已损坏", 400, "INVALID_REVISION");
  }
  const {
    id: _id,
    createdAt: _c,
    updatedAt: _u,
    archivedAt: _a,
    linkedPaperTitle: _pt,
    linkedProjectTitle: _prt,
    ...rest
  } = snapshot;
  return updateTopic(id, rest, actor);
}

export function restoreStepRevision(stepId: string, revisionId: string, actor: "user" | "mcp" = "user"): ResearchStep {
  const rev = sqlite.prepare("SELECT snapshot FROM record_revisions WHERE id = ? AND entity_type = 'steps' AND entity_id = ?")
    .get(revisionId, stepId) as { snapshot: string } | undefined;
  if (!rev) throw new ServiceError("版本记录不存在", 404, "NOT_FOUND");
  let snapshot: Record<string, unknown>;
  try {
    snapshot = JSON.parse(rev.snapshot) as Record<string, unknown>;
  } catch {
    throw new ServiceError("版本快照已损坏", 400, "INVALID_REVISION");
  }
  const {
    id: _id,
    topicId: _t,
    createdBy: _cb,
    createdAt: _c,
    updatedAt: _u,
    attachmentCount: _ac,
    hasPlan: _hp,
    hasResult: _hr,
    ...rest
  } = snapshot;
  return updateStep(stepId, rest, actor);
}

export function exportTopicOutline(topicId: string): { title: string; markdown: string } {
  const tree = getTopicTree(topicId, { includeContent: true, includePruned: true });
  return {
    title: tree.topic.title,
    markdown: buildTopicOutlineMarkdown(tree.topic, tree.steps),
  };
}
