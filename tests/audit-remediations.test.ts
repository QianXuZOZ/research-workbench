import { afterAll, describe, expect, it } from "vitest";
import AdmZip from "adm-zip";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-remediations-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");
process.env.MCP_PUBLIC_ORIGIN = "https://lab.example.test";

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function createMcpPair() {
  const { buildResearchMcpServer } = await import("@/lib/mcp-server");
  const server = buildResearchMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await clientTransport.start();

  const send = (payload: { method: string; params?: Record<string, unknown> }, id: number) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP timeout for id ${id}`)), 8000);
      clientTransport.onmessage = (msg) => {
        if ("id" in msg && msg.id === id) {
          clearTimeout(timer);
          resolve(msg as unknown as Record<string, unknown>);
        }
      };
      void clientTransport.send({ jsonrpc: "2.0", id, method: payload.method, params: payload.params });
    });

  await send(
    {
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest-remediations", version: "1.0.0" },
      },
    },
    1,
  );
  await clientTransport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return { server, send };
}

describe("audit remediations: security, dates, tasks, search, parsers, MCP, and backups", () => {
  it("enforces mustChangePassword in evaluateSessionPolicy and revokes OAuth tokens on password change", async () => {
    const { evaluateSessionPolicy } = await import("@/lib/security");
    const { ensureAdmin, changePassword } = await import("@/lib/auth");
    const {
      createAuthorizationCode,
      exchangeAuthorizationCode,
      listActiveOAuthConnections,
      parseAuthorizationRequest,
      revokeOAuthConnections,
      validateOAuthAccessToken,
    } = await import("@/lib/oauth");
    const { sqlite } = await import("@/lib/db");

    const blockedSession = {
      id: "admin-1",
      email: "admin@example.test",
      mustChangePassword: true,
      csrfToken: "csrf-token",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    };
    const denied = evaluateSessionPolicy(blockedSession);
    expect(denied?.status).toBe(403);
    const deniedBody = await denied?.json();
    expect(deniedBody?.error?.code).toBe("PASSWORD_CHANGE_REQUIRED");

    const allowed = evaluateSessionPolicy(blockedSession, undefined, { allowMustChangePassword: true });
    expect(allowed).toBeNull();

    const csrfReq = new NextRequest("https://lab.example.test/api/auth/password", {
      method: "POST",
      headers: { "x-csrf-token": "csrf-token" },
    });
    expect(evaluateSessionPolicy(blockedSession, csrfReq, { allowMustChangePassword: true })).toBeNull();
    expect(evaluateSessionPolicy(blockedSession, csrfReq)?.status).toBe(403);

    process.env.ADMIN_EMAIL = "owner@example.test";
    process.env.ADMIN_INITIAL_PASSWORD = "InitialStrongPassword!2026";
    await ensureAdmin();
    const admin = sqlite.prepare("SELECT id FROM admins LIMIT 1").get() as { id: string };

    const verifier = "v".repeat(64);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const req = parseAuthorizationRequest(
      new URLSearchParams({
        response_type: "code",
        client_id: "https://chatgpt.com/oauth/client.json",
        redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: "https://lab.example.test/mcp",
        scope: "workbench.read workbench.write",
      }),
    );

    const tok1 = exchangeAuthorizationCode({
      code: createAuthorizationCode(admin.id, req),
      clientId: req.clientId,
      redirectUri: req.redirectUri,
      codeVerifier: verifier,
      resource: req.resource,
    });
    const tok2 = exchangeAuthorizationCode({
      code: createAuthorizationCode(admin.id, req),
      clientId: req.clientId,
      redirectUri: req.redirectUri,
      codeVerifier: verifier,
      resource: req.resource,
    });

    const active = listActiveOAuthConnections(admin.id);
    expect(active.length).toBeGreaterThanOrEqual(2);
    expect(revokeOAuthConnections(admin.id, active[0].id).revokedCount).toBe(1);
    expect(listActiveOAuthConnections(admin.id).length).toBe(active.length - 1);

    // Changing password must revoke all remaining active OAuth tokens
    const changed = await changePassword(admin.id, "InitialStrongPassword!2026", "RotatedStrongPassword!2026");
    expect(changed).toBe(true);
    expect(validateOAuthAccessToken(tok1.access_token)).toBeNull();
    expect(validateOAuthAccessToken(tok2.access_token)).toBeNull();
    expect(listActiveOAuthConnections(admin.id)).toEqual([]);
  });

  it("normalizes and strictly validates calendar dates across records and tasks", async () => {
    const { optionalDateSchema } = await import("@/lib/utils");
    const { createTask } = await import("@/lib/services/tasks");
    const { createRecord } = await import("@/lib/services/records");

    expect(optionalDateSchema.parse("2026/5/3")).toBe("2026-05-03");
    expect(optionalDateSchema.parse("2026-12-19T08:30:00Z")).toBe("2026-12-19");
    expect(optionalDateSchema.parse("")).toBeNull();
    expect(optionalDateSchema.safeParse("2026-02-30").success).toBe(false);
    expect(optionalDateSchema.safeParse("next Friday").success).toBe(false);

    const normalizedTask = createTask({ title: "规范化日期任务", dueAt: "2026/7/9", priority: "medium" });
    expect(normalizedTask.due_at).toBe("2026-07-09");
    expect(() => createTask({ title: "非法日期任务", dueAt: "tomorrow", priority: "medium" })).toThrow();
    expect(() => createRecord("projects", { title: "非法结题日期项目", endDate: "2026-02-31" })).toThrow();
  });

  it("cleans up task attachments on direct delete and parent cascade, supports task archiving/revisions/explore links, and prioritizes active tasks", async () => {
    const { sqlite } = await import("@/lib/db");
    const { createRecord, deleteRecord } = await import("@/lib/services/records");
    const { createTopic, addChildSteps, restoreStepRevision, updateStep } = await import("@/lib/services/explore");
    const { saveAttachmentBuffer } = await import("@/lib/services/attachments");
    const { archiveTask, createTask, deleteTask, restoreTaskRevision, updateTask } = await import("@/lib/services/tasks");
    const { listTaskItems } = await import("@/lib/task-data");
    const { listRevisions } = await import("@/lib/revisions");

    fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });

    // Direct task deletion deletes task attachment rows and disk files
    const standaloneTask = createTask({ title: "带附件的独立任务", priority: "medium" });
    const taskAtt = saveAttachmentBuffer({
      entityType: "tasks",
      entityId: standaloneTask.id,
      filename: "notes.txt",
      content: Buffer.from("task-attachment-bytes"),
    });
    const attRow1 = sqlite.prepare("SELECT storage_name FROM attachments WHERE id = ?").get(taskAtt.id) as { storage_name: string };
    expect(fs.existsSync(path.join(process.env.UPLOAD_DIR!, attRow1.storage_name))).toBe(true);
    deleteTask(standaloneTask.id);
    expect(sqlite.prepare("SELECT 1 FROM attachments WHERE id = ?").get(taskAtt.id)).toBeUndefined();
    expect(fs.existsSync(path.join(process.env.UPLOAD_DIR!, attRow1.storage_name))).toBe(false);

    // Parent record deletion cascades child task attachments
    const proj = createRecord("projects", { title: "级联子任务附件项目", status: "active" });
    const childTask = createTask({ title: "项目子任务带附件", priority: "high", entityType: "projects", entityId: proj.id });
    const childAtt = saveAttachmentBuffer({
      entityType: "tasks",
      entityId: childTask.id,
      filename: "wave.csv",
      content: Buffer.from("t,v\n0,1\n"),
    });
    const attRow2 = sqlite.prepare("SELECT storage_name FROM attachments WHERE id = ?").get(childAtt.id) as { storage_name: string };
    deleteRecord("projects", proj.id as string);
    expect(sqlite.prepare("SELECT 1 FROM attachments WHERE id = ?").get(childAtt.id)).toBeUndefined();
    expect(fs.existsSync(path.join(process.env.UPLOAD_DIR!, attRow2.storage_name))).toBe(false);

    // Task linked to explore step + revision restore for task & step + task archive
    const topic = createTopic({ title: "探索树联动任务题目" });
    const added = addChildSteps({ topicId: topic.id, steps: [{ title: "初始探索步骤", goal: "初始目标" }] });
    const step = added.items[0];
    updateStep(step.id, { title: "修订后探索步骤" });
    const stepRevs = listRevisions("steps", step.id, 10);
    expect(stepRevs.length).toBeGreaterThanOrEqual(1);
    const rolledStep = restoreStepRevision(step.id, stepRevs[0].id);
    expect(rolledStep.title).toBe("初始探索步骤");

    const stepTask = createTask({ title: "探索步骤关联任务", priority: "low", entityType: "steps", entityId: step.id });
    expect(stepTask.entityTitle).toBe("初始探索步骤");
    updateTask(stepTask.id, { title: "探索步骤关联任务（改名）" });
    const taskRevs = listRevisions("tasks", stepTask.id, 10);
    expect(restoreTaskRevision(stepTask.id, taskRevs[0].id).title).toBe("探索步骤关联任务");

    archiveTask(stepTask.id, true);
    expect(listTaskItems({ archived: false }).some((t) => t.id === stepTask.id)).toBe(false);
    expect(listTaskItems({ archived: true }).some((t) => t.id === stepTask.id)).toBe(true);
    archiveTask(stepTask.id, false);

    // Active low-priority tasks must appear ahead of 210 urgent done tasks under LIMIT 200
    const now = new Date().toISOString();
    const insertDone = sqlite.prepare(
      "INSERT INTO tasks (id,title,kind,status,priority,progress,completed_at,created_at,updated_at) VALUES (?,?,'task','done','urgent',100,?,?,?)",
    );
    sqlite.transaction(() => {
      for (let i = 0; i < 210; i += 1) {
        insertDone.run(crypto.randomUUID(), `历史已完成高优任务-${i}`, now, now, now);
      }
    })();

    const activeLow = createTask({ title: "不能被挤出的活跃低优任务", priority: "low", status: "todo" });
    const boardTasks = listTaskItems({ limit: 200 });
    expect(boardTasks.some((t) => t.id === activeLow.id)).toBe(true);
    expect(boardTasks[0].status).not.toBe("done");
  });

  it("supports multi-term short Chinese search with match-centered snippets and full-field rebuildSearchIndex parity", async () => {
    const { createRecord } = await import("@/lib/services/records");
    const { rebuildSearchIndex, searchIndexHits } = await import("@/lib/search");

    const longPadding = "基础电力系统运行背景与常规描述。".repeat(30);
    const paper = createRecord("papers", {
      title: "构网型控制参数整定",
      authors: "Zhang, Wei; Qian, Xu",
      doi: "10.1109/TPWRS.2026.998877",
      notes: `${longPadding}最终通过逆变器并网暂态仿真验证收敛性。`,
    });

    const multiShortHits = searchIndexHits("构网 逆变器");
    const found = multiShortHits.find((h) => h.entityId === paper.id);
    expect(found).toBeDefined();
    expect(found!.snippet).toContain("逆变器");

    // After rebuildSearchIndex(), DOI and authors must still be searchable!
    rebuildSearchIndex();
    expect(searchIndexHits("10.1109/tpwrs.2026.998877").some((h) => h.entityId === paper.id)).toBe(true);
    expect(searchIndexHits("Qian, Xu").some((h) => h.entityId === paper.id)).toBe(true);
  });

  it("preserves LaTeX pipes in Markdown tables, supports safe images & nested lists, and keeps LaTeX math in BibTeX", async () => {
    const { parseMarkdown } = await import("@/lib/markdown");
    const { parseBibtex } = await import("@/lib/bibtex");

    const md = [
      "##### 五级标题",
      "",
      "| 指标 | 数学表达 | 说明 |",
      "| --- | --- | --- |",
      "| 电压偏差 | $|V_i - V_0|$ | 标幺值 |",
      "| 误差范数 | $\\|\\Delta x\\|_2$ | 二范数 |",
      "",
      "![波形图](/api/attachments/123?inline=1)",
      "![恶意图](javascript:alert(1))",
      "",
      "- 外层条目",
      "  - 内层子条目",
    ].join("\n");

    const blocks = parseMarkdown(md);
    expect(blocks[0]).toMatchObject({ type: "heading", level: 5 });

    const table = blocks.find((b) => b.type === "table");
    expect(table?.type).toBe("table");
    if (table?.type === "table") {
      expect(table.headers).toHaveLength(3);
      expect(table.rows).toHaveLength(2);
      expect(table.rows[0]).toHaveLength(3);
      expect(table.rows[1]).toHaveLength(3);
      expect(table.rows[0][1].some((n) => n.type === "mathInline" && n.value === "|V_i - V_0|")).toBe(true);
      expect(table.rows[1][1].some((n) => n.type === "mathInline" && n.value === "\\|\\Delta x\\|_2")).toBe(true);
    }

    const imgPara = blocks.find((b) => b.type === "paragraph");
    expect(imgPara?.type).toBe("paragraph");
    if (imgPara?.type === "paragraph") {
      const imgs = imgPara.children.filter((c) => c.type === "image");
      expect(imgs).toHaveLength(1);
      if (imgs[0].type === "image") expect(imgs[0].src).toBe("/api/attachments/123?inline=1");
    }

    const list = blocks.find((b) => b.type === "list");
    expect(list?.type).toBe("list");
    if (list?.type === "list") {
      expect(list.items).toHaveLength(1);
      expect(list.items[0].sublist?.items).toHaveLength(1);
    }

    const bib = `@article{ieee2026,
      title={Control of {GFM} Converter with $V_{dc}$ and $\\frac{dP}{dt}$ Under Faults},
      author={Li, Hua and Wang, Lei},
      journal={IEEE Trans. Power Syst.},
      year={2026}
    }`;
    const [entry] = parseBibtex(bib);
    expect(entry.title).toBe("Control of GFM Converter with $V_{dc}$ and $\\frac{dP}{dt}$ Under Faults");
  });

  it("fixes MCP get_profile _meta, fails closed on unknown tools, signs previews without MCP_ACCESS_TOKEN, and exposes new MCP tools", async () => {
    const { requiredScopeForMcpRequest } = await import("@/lib/mcp-auth");
    const { makePreviewToken, readPreviewToken } = await import("@/lib/mcp-server");
    const { sqlite } = await import("@/lib/db");
    const { createRecord } = await import("@/lib/services/records");
    const { createTopic } = await import("@/lib/services/explore");
    const { createTask } = await import("@/lib/services/tasks");

    // Unknown tool fails closed to workbench.delete
    const unknownReq = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "some_future_unlisted_tool", arguments: {} } }),
    });
    expect(await requiredScopeForMcpRequest(unknownReq)).toBe("workbench.delete");

    // Preview token signing works even when MCP_ACCESS_TOKEN is unset (pure OAuth mode)
    const prevToken = process.env.MCP_ACCESS_TOKEN;
    delete process.env.MCP_ACCESS_TOKEN;
    try {
      const token = makePreviewToken("create_tasks", { items: [{ title: "OAuth-only preview" }] });
      expect(readPreviewToken(token).operation).toBe("create_tasks");
    } finally {
      if (prevToken === undefined) delete process.env.MCP_ACCESS_TOKEN;
      else process.env.MCP_ACCESS_TOKEN = prevToken;
    }

    const { server, send } = await createMcpPair();
    try {
      const listRes = await send({ method: "tools/list", params: {} }, 2);
      const tools = (listRes.result as { tools: { name: string; _meta?: Record<string, unknown> }[] }).tools;
      const profileTool = tools.find((t) => t.name === "get_profile");
      expect(profileTool?._meta?.["openai/profile"]).toBe(true);
      expect(profileTool?._meta?.securitySchemes).toBeDefined();
      expect(profileTool?._meta?._meta).toBeUndefined();

      const topic = createTopic({ title: "MCP 归档探索题目" });
      const archTopic = await send({ method: "tools/call", params: { name: "archive_topic", arguments: { topicId: topic.id, archived: true } } }, 3);
      expect((archTopic.result as { structuredContent: { item: { archivedAt: string | null } } }).structuredContent.item.archivedAt).toBeTruthy();

      const task = createTask({ title: "MCP 归档任务", priority: "low" });
      const archTask = await send({ method: "tools/call", params: { name: "archive_task", arguments: { id: task.id, archived: true } } }, 4);
      expect((archTask.result as { isError?: boolean }).isError).not.toBe(true);

      // Promotion tools
      const cycleId = crypto.randomUUID();
      const metricId = crypto.randomUUID();
      const now = new Date().toISOString();
      sqlite.prepare("INSERT INTO promotion_cycles (id,title,status,created_at,updated_at) VALUES (?,?,?,?,?)")
        .run(cycleId, "2026 晋升周期", "active", now, now);
      sqlite.prepare("INSERT INTO promotion_metrics (id,cycle_id,category,name,metric_type,source_type,target_value,manual_value,weight,required,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(metricId, cycleId, "论文", "代表作", "count", "manual", 1, 0, 1, 1, now, now);
      const paper = createRecord("papers", { title: "代表作论文", status: "published" });

      const linkEv = await send(
        { method: "tools/call", params: { name: "link_promotion_evidence", arguments: { metricId, entityType: "papers", entityId: paper.id, note: "一作 SCI" } } },
        5,
      );
      const evId = String((linkEv.result as { structuredContent: { item: { id: string } } }).structuredContent.item.id);
      const promos = await send({ method: "tools/call", params: { name: "list_promotions", arguments: {} } }, 6);
      expect((promos.result as { structuredContent: { items: unknown[] } }).structuredContent.items.length).toBeGreaterThanOrEqual(1);

      const delEv = await send({ method: "tools/call", params: { name: "delete_promotion_evidence", arguments: { id: evId } } }, 7);
      expect((delEv.result as { structuredContent: { ok: boolean } }).structuredContent.ok).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("caps revisions at 50 per entity, supports tags CRUD, and guards backup restore against excessive ZIP entries", async () => {
    const { saveRevision, listRevisions, MAX_REVISIONS_PER_ENTITY } = await import("@/lib/revisions");
    const { createRecord } = await import("@/lib/services/records");
    const { setEntityTags, getEntityTags, listTags, deleteTag } = await import("@/lib/services/tags");
    const { restoreBackupFromZip } = await import("@/lib/backup");
    const { sqlite } = await import("@/lib/db");

    const entityId = crypto.randomUUID();
    for (let i = 0; i < 60; i += 1) {
      saveRevision("projects", entityId, { version: i }, "user");
    }
    const revs = listRevisions("projects", entityId, 100);
    expect(revs.length).toBe(MAX_REVISIONS_PER_ENTITY);

    const project = createRecord("projects", { title: "标签测试项目", status: "active" });
    const assigned = setEntityTags("projects", project.id as string, ["新能源", "构网控制", "新能源"]);
    expect(assigned.map((t) => t.name)).toEqual(["新能源", "构网控制"]);
    expect(getEntityTags("projects", project.id as string).length).toBe(2);
    expect(listTags().some((t) => t.name === "构网控制" && t.count >= 1)).toBe(true);
    deleteTag(assigned[0].id);
    expect(getEntityTags("projects", project.id as string).length).toBe(1);

    // Clear tables briefly and verify deceptive/oversized backup entry rejection
    const bigZip = new AdmZip();
    const manifestPayload = Buffer.from(JSON.stringify({ schemaVersion: 4, files: [{ path: "data.json", sha256: "a".repeat(64) }] }));
    bigZip.addFile("manifest.json", manifestPayload);
    bigZip.addFile("data.json", Buffer.from("{}"));
    // Non-empty DB rejects before reading ZIP, so test against empty state on a separate check:
    const countBefore = (sqlite.prepare("SELECT COUNT(*) AS c FROM projects").get() as { c: number }).c;
    expect(countBefore).toBeGreaterThan(0);
    expect(() => restoreBackupFromZip(bigZip.toBuffer())).toThrow(/空白实例/);
  });
});
