import { createHmac, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { getOrCreateMcpPreviewSecret } from "@/lib/app-settings";
import { getDashboardData } from "@/lib/dashboard-data";
import { sqlite } from "@/lib/db";
import { listInboxItems } from "@/lib/inbox-data";
import { inboxTargetSchema, deleteInboxItem, processInboxItem } from "@/lib/inbox-workflow";
import { lookupLiteratureMetadata } from "@/lib/literature-lookup";
import { getCurrentMcpAuth } from "@/lib/mcp-auth";
import { getPromotionOverview } from "@/lib/promotion";
import { createQuickCapture } from "@/lib/quick-capture";
import { getRecordDetailData, listRecordPage } from "@/lib/record-data";
import { recordTypes } from "@/lib/records";
import { getResearchContext } from "@/lib/research-context";
import { createRecord, deleteRecord, deleteRecordsBulk, deleteRecordsInTransaction, prepareRecordData, removeAttachmentFiles, updateRecord, archiveRecord } from "@/lib/services/records";
import { STEP_DECISIONS, STEP_FEASIBILITIES, STEP_STATUSES, TOPIC_STATUSES } from "@/lib/explore-types";
import {
  addChildSteps,
  archiveTopic,
  createStepInputSchema,
  createTopic,
  deleteStep,
  deleteTopic,
  getStepContext,
  getTopicTree,
  listTopics,
  recordStepResult,
  updateStep,
  updateTopic,
} from "@/lib/services/explore";
import { decodeBase64Payload, deleteAttachment, getMcpMaxUploadBytes, saveAttachmentBuffer } from "@/lib/services/attachments";
import { createLink, deleteLink, entityExists } from "@/lib/services/links";
import { archiveTask, createTask, deleteTask, deleteTasksBulk, deleteTasksInTransaction, updateTask } from "@/lib/services/tasks";
import { listTaskItems } from "@/lib/task-data";
import { taskSchema } from "@/lib/tasks";
import { nowIso, optionalDateSchema } from "@/lib/utils";
import { deleteWeeklyReview, saveWeeklyReview } from "@/lib/weekly-review";
import { getFocusData, getWeeklyReviewData } from "@/lib/workflow-data";
import { searchWorkspace } from "@/lib/workspace-search";

const recordTypeSchema = z.enum(recordTypes);
const attachmentEntityTypeSchema = z.enum([...recordTypes, "tasks", "topics", "steps"]);
const taskStatusSchema = z.enum(["todo", "doing", "done", "blocked"]);
const prioritySchema = z.enum(["low", "medium", "high", "urgent"]);
const bulkOperationSchema = z.enum(["create_records", "update_records", "delete_records", "create_tasks", "update_tasks", "delete_tasks"]);
const quickCaptureTypeSchema = z.enum(["inbox", "task", "question", "finding", "literature"]);
const inboxStatusSchema = z.enum(["inbox", "processed"]);
const readSecuritySchemes = [{ type: "oauth2" as const, scopes: ["workbench.read"] }];
const writeSecuritySchemes = [{ type: "oauth2" as const, scopes: ["workbench.write"] }];
const deleteSecuritySchemes = [{ type: "oauth2" as const, scopes: ["workbench.delete"] }];
const destructiveAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const archiveAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const PREVIEW_TTL_MS = 15 * 60_000;

function result(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent: typeof value === "object" && value !== null ? value as Record<string, unknown> : undefined,
  };
}

function previewSecret() {
  const configured = process.env.MCP_ACCESS_TOKEN?.trim() ?? "";
  if (configured.length >= 32) return configured;
  return getOrCreateMcpPreviewSecret();
}

export function makePreviewToken(operation: string, payload: unknown, exp = Date.now() + PREVIEW_TTL_MS) {
  const nonce = crypto.randomUUID();
  const encoded = Buffer.from(JSON.stringify({ operation, payload, nonce, exp }), "utf8").toString("base64url");
  const signature = createHmac("sha256", previewSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function readPreviewToken(token: string) {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) throw new Error("Invalid preview token");
  const expected = createHmac("sha256", previewSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error("Invalid preview signature");
  const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
    operation: string;
    payload: Record<string, unknown>;
    nonce?: string;
    exp?: number;
  };
  if (!decoded.nonce || typeof decoded.exp !== "number") throw new Error("Invalid preview token payload");
  if (decoded.exp <= Date.now()) throw new Error("Preview token has expired");
  return { operation: decoded.operation, payload: decoded.payload, nonce: decoded.nonce, exp: decoded.exp };
}

function executeBulk(operation: string, payload: Record<string, unknown>, cleanupFiles: string[]) {
  if (operation === "create_records") {
    const type = recordTypeSchema.parse(payload.type);
    const items = z.array(z.record(z.string(), z.unknown())).min(1).max(100).parse(payload.items);
    const validated = items.map((item) => prepareRecordData(type, item));
    return { items: validated.map((item) => createRecord(type, item, "mcp")) };
  }
  if (operation === "update_records") {
    const type = recordTypeSchema.parse(payload.type);
    const items = z.array(z.object({ id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) })).min(1).max(100).parse(payload.items);
    return { items: items.map((item) => updateRecord(type, item.id, item.patch, "mcp")) };
  }
  if (operation === "delete_records") {
    const type = recordTypeSchema.parse(payload.type);
    const items = z.array(z.object({ id: z.string().uuid() })).min(1).max(100).parse(payload.items);
    const res = deleteRecordsInTransaction(type, items.map((item) => item.id), "mcp");
    cleanupFiles.push(...res.deletedFiles);
    return { type, count: res.deleted.length, deleted: res.deleted };
  }
  if (operation === "create_tasks") {
    const items = z.array(taskSchema).min(1).max(100).parse(payload.items);
    return { items: items.map((item) => createTask(item, "mcp")) };
  }
  if (operation === "update_tasks") {
    const items = z.array(z.object({ id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) })).min(1).max(100).parse(payload.items);
    return { items: items.map((item) => updateTask(item.id, item.patch, "mcp")) };
  }
  if (operation === "delete_tasks") {
    const items = z.array(z.object({ id: z.string().uuid() })).min(1).max(100).parse(payload.items);
    const res = deleteTasksInTransaction(items.map((item) => item.id), "mcp");
    cleanupFiles.push(...res.deletedFiles);
    return { count: res.deleted.length, deleted: res.deleted };
  }
  throw new Error("Unsupported bulk operation");
}

export function executePreviewedBulkOperation(previewToken: string) {
  const preview = readPreviewToken(previewToken);
  const cleanupFiles: string[] = [];
  const outcome = sqlite.transaction(() => {
    const now = nowIso();
    sqlite.prepare("DELETE FROM mcp_consumed_tokens WHERE expires_at <= ?").run(now);
    try {
      sqlite.prepare("INSERT INTO mcp_consumed_tokens (nonce, expires_at, consumed_at) VALUES (?, ?, ?)")
        .run(preview.nonce, new Date(preview.exp).toISOString(), now);
    } catch (error) {
      if (String(error).includes("UNIQUE") || String(error).includes("PRIMARY")) {
        throw new Error("Preview token has already been used");
      }
      throw error;
    }
    return { operation: preview.operation, ...executeBulk(preview.operation, preview.payload, cleanupFiles) };
  })();
  removeAttachmentFiles(cleanupFiles);
  return outcome;
}

export function buildResearchMcpServer() {
  const server = new McpServer({ name: "research-workbench", version: "3.2.0" }, { capabilities: { tools: {} } });

  server.registerTool("get_profile", {
    description: "Return the stable Research Workbench administrator profile represented by this authenticated connection.",
    inputSchema: {},
    outputSchema: {
      id: z.string().min(1),
      name: z.string().optional(),
      email: z.string().optional(),
      nickname: z.string().optional(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: { "openai/profile": true, securitySchemes: readSecuritySchemes },
  }, async () => {
    const auth = getCurrentMcpAuth();
    const admin = (auth?.adminId
      ? sqlite.prepare("SELECT id,email FROM admins WHERE id = ? LIMIT 1").get(auth.adminId)
      : sqlite.prepare("SELECT id,email FROM admins LIMIT 1").get()
    ) as { id: string; email: string } | undefined;
    if (!admin) throw new Error("Administrator profile is not configured");
    const settings = Object.fromEntries((sqlite.prepare("SELECT key,value FROM settings WHERE key IN ('displayName','workbenchName')").all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
    const profile = {
      id: admin.id,
      ...(settings.displayName ? { name: settings.displayName } : {}),
      email: admin.email,
      ...(settings.workbenchName ? { nickname: settings.workbenchName } : {}),
    };
    return { content: [{ type: "text" as const, text: JSON.stringify(profile) }], structuredContent: profile };
  });

  server.registerTool("search_workspace", {
    description: "Search the whole research workspace, including records, tasks, Inbox items, and weekly reviews.",
    inputSchema: { query: z.string().trim().min(2).max(120), limit: z.number().int().min(1).max(50).default(20) },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ query, limit }) => {
    const items = searchWorkspace(query, limit);
    return result({ count: items.length, items });
  });

  server.registerTool("search_records", {
    description: "Backward-compatible alias for search_workspace. Searches records, tasks, Inbox items, and weekly reviews.",
    inputSchema: { query: z.string().trim().min(2).max(120), limit: z.number().int().min(1).max(50).default(20) },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ query, limit }) => {
    const items = searchWorkspace(query, limit);
    return result({ count: items.length, items });
  });

  server.registerTool("list_records", {
    description: "List records of one research type with optional status, archived, and text filters.",
    inputSchema: {
      type: recordTypeSchema,
      status: z.string().optional(),
      query: z.string().optional(),
      archived: z.boolean().default(false),
      limit: z.number().int().min(1).max(200).default(100),
      offset: z.number().int().min(0).default(0),
    },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ type, status, query, archived, limit, offset }) => result(listRecordPage(type, { status, query, archived, limit, offset })));

  server.registerTool("get_record", {
    description: "Get one record with tasks, attachments metadata, links, and recent revisions.",
    inputSchema: { type: recordTypeSchema, id: z.string().uuid() },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ type, id }) => {
    const detail = getRecordDetailData(type, id);
    if (!detail) throw new Error("Record not found");
    return result(detail);
  });

  server.registerTool("get_dashboard", {
    description: "Get the same dashboard summary used by the web overview.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async () => result(getDashboardData()));

  server.registerTool("get_focus", {
    description: "Get today's research focus: overdue/active tasks, next-7-day tasks, pending Inbox items, and stale projects.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async () => result(getFocusData()));

  server.registerTool("list_inbox", {
    description: "List Inbox items waiting to be organized or already processed.",
    inputSchema: {
      status: inboxStatusSchema.default("inbox"),
      query: z.string().trim().max(120).default(""),
      limit: z.number().int().min(1).max(200).default(100),
    },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ status, query, limit }) => {
    const items = listInboxItems(status, query, limit);
    return result({ count: items.length, items });
  });

  server.registerTool("get_weekly_review", {
    description: "Get the current week's automatic review summary, saved reflection, next-week focus, findings, completed tasks, and stale projects.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async () => result(getWeeklyReviewData()));

  server.registerTool("get_research_context", {
    description: "Get one project's complete research context: questions, hypotheses, experiments, runs, findings, artifacts, tasks, semantic links, and linked papers/patents.",
    inputSchema: { projectId: z.string().uuid() },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ projectId }) => result(getResearchContext(projectId)));

  server.registerTool("list_tasks", {
    description: "List active or archived tasks with optional status, parent record, and due-date filters.",
    inputSchema: {
      status: taskStatusSchema.optional(),
      entityType: z.string().max(30).optional(),
      entityId: z.string().uuid().optional(),
      dueBefore: z.string().optional(),
      archived: z.boolean().default(false),
      limit: z.number().int().min(1).max(200).default(100),
    },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ status, entityType, entityId, dueBefore, archived, limit }) => {
    const items = listTaskItems({ status, entityType, entityId, dueBefore, archived, limit });
    return result({ count: items.length, items });
  });

  server.registerTool("create_record", {
    description: "Create one research record.",
    inputSchema: { type: recordTypeSchema, data: z.record(z.string(), z.unknown()) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ type, data }) => result({ item: createRecord(type, data, "mcp") }));

  server.registerTool("update_record", {
    description: "Update one research record and preserve its previous version.",
    inputSchema: { type: recordTypeSchema, id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ type, id, patch }) => result({ item: updateRecord(type, id, patch, "mcp") }));

  server.registerTool("create_task", {
    description: "Create one task or milestone.",
    inputSchema: taskSchema.shape,
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async (input) => result({ item: createTask(input, "mcp") }));

  server.registerTool("update_task", {
    description: "Update one task and preserve its previous version.",
    inputSchema: { id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ id, patch }) => result({ item: updateTask(id, patch, "mcp") }));

  server.registerTool("capture_item", {
    description: "Quickly capture an Inbox item, task, research question, finding, or literature item using the same workflow as the web quick-capture dialog.",
    inputSchema: {
      type: quickCaptureTypeSchema,
      title: z.string().trim().min(1).max(300),
      notes: z.string().max(5000).nullable().optional(),
      url: z.string().trim().max(2000).nullable().optional(),
      dueAt: optionalDateSchema,
      priority: prioritySchema.optional(),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async (input) => result({ created: createQuickCapture(input, "mcp") }));

  server.registerTool("process_inbox_item", {
    description: "Convert one pending Inbox item into a task, research question, finding, or literature item and mark the Inbox item processed.",
    inputSchema: { id: z.string().uuid(), targetType: inboxTargetSchema },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ id, targetType }) => {
    try {
      return result(processInboxItem(id, targetType, "mcp"));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "INBOX_NOT_FOUND") throw new Error("Inbox item not found");
      if (message === "ALREADY_PROCESSED") throw new Error("Inbox item is already processed");
      throw error;
    }
  });

  server.registerTool("save_weekly_review", {
    description: "Create or update a weekly review. If period dates are omitted, saves to the current Monday-Sunday review period.",
    inputSchema: {
      periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      reflection: z.string().max(10000).nullable().optional(),
      nextFocus: z.string().max(10000).nullable().optional(),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ periodStart, periodEnd, reflection, nextFocus }) => {
    const current = getWeeklyReviewData();
    const item = saveWeeklyReview({
      periodStart: periodStart ?? current.start,
      periodEnd: periodEnd ?? current.end,
      reflection,
      nextFocus,
    }, "mcp");
    return result({ item });
  });

  server.registerTool("bulk_create_records", {
    description: "Atomically create up to 100 records of one type.",
    inputSchema: { type: recordTypeSchema, items: z.array(z.record(z.string(), z.unknown())).min(1).max(100) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ type, items }) => {
    const validated = items.map((item) => prepareRecordData(type, item));
    return result({ items: sqlite.transaction(() => validated.map((item) => createRecord(type, item, "mcp")))() });
  });

  server.registerTool("bulk_update_records", {
    description: "Atomically update up to 100 records.",
    inputSchema: { type: recordTypeSchema, items: z.array(z.object({ id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) })).min(1).max(100) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ type, items }) => result({ items: sqlite.transaction(() => items.map((item) => updateRecord(type, item.id, item.patch, "mcp")))() }));

  server.registerTool("bulk_create_tasks", {
    description: "Atomically create up to 100 tasks.",
    inputSchema: { items: z.array(taskSchema).min(1).max(100) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ items }) => result({ items: sqlite.transaction(() => items.map((item) => createTask(item, "mcp")))() }));

  server.registerTool("bulk_update_tasks", {
    description: "Atomically update up to 100 tasks.",
    inputSchema: { items: z.array(z.object({ id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) })).min(1).max(100) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ items }) => result({ items: sqlite.transaction(() => items.map((item) => updateTask(item.id, item.patch, "mcp")))() }));

  server.registerTool("preview_bulk_operation", {
    description: "Validate a batch write or delete and return a signed preview token. Use this before execute_bulk_operation for AI-assisted batch changes.",
    inputSchema: { operation: bulkOperationSchema, type: recordTypeSchema.optional(), items: z.array(z.record(z.string(), z.unknown())).min(1).max(100) },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ operation, type, items }) => {
    const payload: Record<string, unknown> = { items, ...(type ? { type } : {}) };
    if ((operation === "create_records" || operation === "update_records" || operation === "delete_records") && !type) {
      throw new Error("type is required for record operations");
    }
    if (operation === "create_records") items.forEach((item) => prepareRecordData(type!, item));
    if (operation === "update_records") z.array(z.object({ id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) })).parse(items);
    if (operation === "delete_records") z.array(z.object({ id: z.string().uuid() })).parse(items);
    if (operation === "create_tasks") z.array(taskSchema).parse(items);
    if (operation === "update_tasks") z.array(z.object({ id: z.string().uuid(), patch: z.record(z.string(), z.unknown()) })).parse(items);
    if (operation === "delete_tasks") z.array(z.object({ id: z.string().uuid() })).parse(items);
    return result({ operation, count: items.length, preview: items.slice(0, 20), previewToken: makePreviewToken(operation, payload) });
  });

  server.registerTool("execute_bulk_operation", {
    description: "Execute a previously previewed signed batch operation.",
    inputSchema: { previewToken: z.string().min(20) },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ previewToken }) => result(executePreviewedBulkOperation(previewToken)));

  server.registerTool("link_records", {
    description: "Create a semantic link between two existing records or tasks.",
    inputSchema: {
      sourceType: z.string().max(30),
      sourceId: z.string().uuid(),
      targetType: z.string().max(30),
      targetId: z.string().uuid(),
      relation: z.string().trim().min(1).max(60).default("related"),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ sourceType, sourceId, targetType, targetId, relation }) => result(createLink({ sourceType, sourceId, targetType, targetId, relation })));

  server.registerTool("archive_record", {
    description: "Archive or restore one research record (non-destructive soft removal from active views and search index).",
    inputSchema: {
      type: recordTypeSchema,
      id: z.string().uuid(),
      archived: z.boolean().default(true),
    },
    annotations: archiveAnnotations,
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ type, id, archived }) => result({ item: archiveRecord(type, id, archived, "mcp") }));

  server.registerTool("delete_record", {
    description: "Permanently delete one research record and cascade-clean its child tasks, attachments, links, tags, revisions, and search index.",
    inputSchema: {
      type: recordTypeSchema,
      id: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ type, id }) => result(deleteRecord(type, id, "mcp")));

  server.registerTool("delete_task", {
    description: "Permanently delete one task or milestone along with its revisions, links, and search index.",
    inputSchema: {
      id: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ id }) => result(deleteTask(id, "mcp")));

  server.registerTool("delete_link", {
    description: "Delete one semantic link between records or tasks.",
    inputSchema: {
      id: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ id }) => result(deleteLink(id, "mcp")));

  server.registerTool("delete_inbox_item", {
    description: "Permanently delete one Inbox item.",
    inputSchema: {
      id: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ id }) => result(deleteInboxItem(id, "mcp")));

  server.registerTool("delete_attachment", {
    description: "Permanently delete one attachment metadata row and its stored file on disk.",
    inputSchema: {
      id: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ id }) => result(deleteAttachment(id, "mcp")));

  server.registerTool("delete_weekly_review", {
    description: "Permanently delete one weekly review by id or periodStart (YYYY-MM-DD).",
    inputSchema: {
      id: z.string().uuid().optional(),
      periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ id, periodStart }) => result(deleteWeeklyReview({ id, periodStart }, "mcp")));

  server.registerTool("bulk_delete_records", {
    description: "Atomically and permanently delete up to 100 research records of one type.",
    inputSchema: {
      type: recordTypeSchema,
      ids: z.array(z.string().uuid()).min(1).max(100),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ type, ids }) => result(deleteRecordsBulk(type, ids, "mcp")));

  server.registerTool("bulk_delete_tasks", {
    description: "Atomically and permanently delete up to 100 tasks.",
    inputSchema: {
      ids: z.array(z.string().uuid()).min(1).max(100),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ ids }) => result(deleteTasksBulk(ids, "mcp")));

  server.registerTool("list_topics", {
    description: "List paper exploration topics with per-topic step and feasibility counts.",
    inputSchema: {
      status: z.enum(TOPIC_STATUSES).optional(),
      archived: z.boolean().default(false),
      query: z.string().trim().max(120).optional(),
    },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ status, archived, query }) => {
    const items = listTopics({ status, archived, query });
    return result({ count: items.length, items });
  });

  server.registerTool("get_topic_tree", {
    description: "Get one paper topic's exploration tree (steps, parent-child structure, feasibility stats, and cross-branch links). Set includeContent=false for a compact overview.",
    inputSchema: {
      topicId: z.string().uuid(),
      includeContent: z.boolean().default(false),
      includePruned: z.boolean().default(true),
    },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ topicId, includeContent, includePruned }) => result(getTopicTree(topicId, { includeContent, includePruned })));

  server.registerTool("get_step_context", {
    description: "Get full context for one exploration step: root-to-parent ancestors, sibling steps, direct children, rejected/low-feasibility lessons in the topic, attachments, links, and revisions.",
    inputSchema: {
      stepId: z.string().uuid(),
    },
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ stepId }) => result(getStepContext(stepId)));

  server.registerTool("create_topic", {
    description: "Create a new paper exploration topic as the root of an exploration tree.",
    inputSchema: {
      title: z.string().trim().min(1).max(300),
      status: z.enum(TOPIC_STATUSES).optional(),
      summary: z.string().max(5000).nullable().optional(),
      background: z.string().max(20000).nullable().optional(),
      targetVenue: z.string().max(200).nullable().optional(),
      keywords: z.string().max(800).nullable().optional(),
      notes: z.string().max(20000).nullable().optional(),
      linkedPaperId: z.string().uuid().nullable().optional(),
      linkedProjectId: z.string().uuid().nullable().optional(),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async (input) => result({ item: createTopic(input, "mcp") }));

  server.registerTool("update_topic", {
    description: "Update a paper exploration topic and save a revision.",
    inputSchema: {
      id: z.string().uuid(),
      patch: z.record(z.string(), z.unknown()),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ id, patch }) => result({ item: updateTopic(id, patch, "mcp") }));

  server.registerTool("add_child_steps", {
    description: "Atomically add one or more parallel research steps under a topic root (omit parentStepId) or under an existing parent step.",
    inputSchema: {
      topicId: z.string().uuid(),
      parentStepId: z.string().uuid().nullable().optional(),
      steps: z.array(createStepInputSchema).min(1).max(30),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ topicId, parentStepId, steps }) => result(addChildSteps({ topicId, parentStepId, steps }, "mcp")));

  server.registerTool("update_step", {
    description: "Update one exploration step's plan, status, parent, feasibility, decision, or paper-outline placement and save a revision.",
    inputSchema: {
      stepId: z.string().uuid(),
      patch: z.record(z.string(), z.unknown()),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ stepId, patch }) => result({ item: updateStep(stepId, patch, "mcp") }));

  server.registerTool("record_step_result", {
    description: "Record local test/experiment conclusions, feasibility rating, reasoning, and evidence pointers for an exploration step without overwriting its plan.",
    inputSchema: {
      stepId: z.string().uuid(),
      result: z.string().trim().min(1).max(50000),
      feasibility: z.enum(STEP_FEASIBILITIES),
      feasibilityReason: z.string().max(5000).nullable().optional(),
      status: z.enum(STEP_STATUSES).default("done"),
      evidence: z.string().max(10000).nullable().optional(),
      decision: z.enum(STEP_DECISIONS).optional(),
      append: z.boolean().default(false),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ stepId, ...rest }) => result(recordStepResult(stepId, rest, "mcp")));

  server.registerTool("upload_attachment", {
    description: "Upload a figure, plot, PDF, CSV, or archive via base64 (or data URI) and attach it to a research step, topic, record, or task.",
    inputSchema: {
      entityType: attachmentEntityTypeSchema,
      entityId: z.string().uuid(),
      filename: z.string().trim().min(1).max(200),
      contentBase64: z.string().min(1),
      mimeType: z.string().trim().max(120).nullable().optional(),
      label: z.string().trim().max(100).nullable().optional(),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ entityType, entityId, filename, contentBase64, mimeType, label }) => {
    const maxBytes = getMcpMaxUploadBytes();
    const { buffer, dataUriMime } = decodeBase64Payload(contentBase64, maxBytes);
    const item = saveAttachmentBuffer({
      entityType,
      entityId,
      filename,
      content: buffer,
      mimeType: mimeType ?? dataUriMime,
      label,
      maxBytes,
      actor: "mcp",
    });
    return result({ item });
  });

  server.registerTool("delete_topic", {
    description: "Permanently delete a paper exploration topic, all of its steps, and their attachments/links/revisions.",
    inputSchema: {
      topicId: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ topicId }) => result(deleteTopic(topicId, "mcp")));

  server.registerTool("delete_step", {
    description: "Permanently delete an exploration step (optionally cascading its entire subtree; otherwise direct children are promoted to the deleted step's parent).",
    inputSchema: {
      stepId: z.string().uuid(),
      cascade: z.boolean().default(false),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ stepId, cascade }) => result(deleteStep(stepId, { cascade }, "mcp")));

  server.registerTool("archive_topic", {
    description: "Archive or restore a paper exploration topic (non-destructive soft removal from active lists and search index).",
    inputSchema: {
      topicId: z.string().uuid(),
      archived: z.boolean().default(true),
    },
    annotations: archiveAnnotations,
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ topicId, archived }) => result({ item: archiveTopic(topicId, archived, "mcp") }));

  server.registerTool("archive_task", {
    description: "Archive or restore a task or milestone (non-destructive removal from the active task board and search index).",
    inputSchema: {
      id: z.string().uuid(),
      archived: z.boolean().default(true),
    },
    annotations: archiveAnnotations,
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ id, archived }) => result({ item: archiveTask(id, archived, "mcp") }));

  server.registerTool("lookup_literature", {
    description: "Look up academic paper metadata from Crossref (DOI) or arXiv and check for duplicates in the literature library.",
    inputSchema: {
      query: z.string().trim().min(3).max(500),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async ({ query }) => result(await lookupLiteratureMetadata(query)));

  server.registerTool("list_promotions", {
    description: "List active promotion cycles, weighted completion progress, required gaps, and auto/manual evidence links.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
    _meta: { securitySchemes: readSecuritySchemes },
  }, async () => result({ items: getPromotionOverview() }));

  server.registerTool("link_promotion_evidence", {
    description: "Attach an existing record, task, topic, or step as manual evidence for a promotion metric.",
    inputSchema: {
      metricId: z.string().uuid(),
      entityType: attachmentEntityTypeSchema,
      entityId: z.string().uuid(),
      note: z.string().max(1000).nullable().optional(),
    },
    _meta: { securitySchemes: writeSecuritySchemes },
  }, async ({ metricId, entityType, entityId, note }) => {
    const metricExists = Boolean(sqlite.prepare("SELECT 1 FROM promotion_metrics WHERE id = ? AND archived_at IS NULL").get(metricId));
    if (!metricExists) throw new Error("Promotion metric not found");
    if (!entityExists(entityType, entityId)) throw new Error("Target evidence entity not found");
    const id = crypto.randomUUID();
    const now = nowIso();
    try {
      sqlite.transaction(() => {
        sqlite.prepare("INSERT INTO promotion_evidence_links (id,metric_id,entity_type,entity_id,note,created_at) VALUES (?,?,?,?,?,?)")
          .run(id, metricId, entityType, entityId, note?.trim() || null, now);
        logActivity("create", `MCP 关联晋升证据：${entityType}`, "promotion", metricId);
      })();
    } catch (error) {
      if (String(error).includes("UNIQUE")) throw new Error("Evidence link already exists");
      throw error;
    }
    return result({ item: { id, metricId, entityType, entityId, note: note?.trim() || null, createdAt: now } });
  });

  server.registerTool("delete_promotion_evidence", {
    description: "Permanently remove one manual promotion evidence link.",
    inputSchema: {
      id: z.string().uuid(),
    },
    annotations: destructiveAnnotations,
    _meta: { securitySchemes: deleteSecuritySchemes },
  }, async ({ id }) => {
    const row = sqlite.prepare("SELECT id, metric_id FROM promotion_evidence_links WHERE id = ?").get(id) as { id: string; metric_id: string } | undefined;
    if (!row) throw new Error("Promotion evidence link not found");
    sqlite.transaction(() => {
      sqlite.prepare("DELETE FROM promotion_evidence_links WHERE id = ?").run(id);
      logActivity("delete", "MCP 删除晋升证据关联", "promotion", row.metric_id);
    })();
    return result({ ok: true, id: row.id });
  });

  return server;
}
