import { afterAll, describe, expect, it } from "vitest";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-mcp-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");
process.env.MCP_ACCESS_TOKEN = "test-mcp-secret-token-with-sufficient-length-32";

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function callMcpTool(clientTransport: InMemoryTransport, id: number, name: string, args: Record<string, unknown>) {
  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for MCP response ${id}`)), 5000);
    clientTransport.onmessage = (message) => {
      if ("id" in message && message.id === id) {
        clearTimeout(timer);
        resolve(message as unknown as Record<string, unknown>);
      }
    };
    void clientTransport.send({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    });
  });
}

describe("MCP server tools and single-use preview token", () => {
  it("returns tasks with entityTitle, plain-text search_workspace results, and rejects replayed/expired preview tokens", async () => {
    const { buildResearchMcpServer, makePreviewToken, executePreviewedBulkOperation } = await import("@/lib/mcp-server");
    const { createRecord } = await import("@/lib/services/records");
    const server = buildResearchMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await clientTransport.start();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Initialize timeout")), 5000);
      clientTransport.onmessage = (msg) => {
        if ("id" in msg && msg.id === 1) {
          clearTimeout(timer);
          resolve();
        }
      };
      void clientTransport.send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      });
    });

    const project = createRecord("projects", { title: "MCP 关联测试项目", status: "active" });

    const createTaskRes = await callMcpTool(clientTransport, 2, "create_task", {
      title: "验证 MCP 任务结构",
      priority: "high",
      dueAt: "2026-12-31",
      entityType: "projects",
      entityId: project.id,
      notes: "<b>bold</b>",
    });
    const taskResult = (createTaskRes.result as { structuredContent: { item: Record<string, unknown> } }).structuredContent.item;
    expect(taskResult.due_at).toBe("2026-12-31");
    expect(taskResult.entityTitle).toBe("MCP 关联测试项目");

    const searchRes = await callMcpTool(clientTransport, 3, "search_workspace", { query: "任务结构" });
    const hits = (searchRes.result as { structuredContent: { items: { snippet: string }[] } }).structuredContent.items;
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].snippet).not.toContain("<mark>");

    const previewRes = await callMcpTool(clientTransport, 4, "preview_bulk_operation", {
      operation: "create_tasks",
      items: [{ title: "批量任务一", priority: "medium" }],
    });
    const token = (previewRes.result as { structuredContent: { previewToken: string } }).structuredContent.previewToken;

    const exec1 = await callMcpTool(clientTransport, 5, "execute_bulk_operation", { previewToken: token });
    expect((exec1.result as { isError?: boolean }).isError).not.toBe(true);

    // Replay with same token must fail
    const exec2 = await callMcpTool(clientTransport, 6, "execute_bulk_operation", { previewToken: token });
    expect((exec2.result as { isError?: boolean }).isError).toBe(true);

    // Expired token must fail
    const expiredToken = makePreviewToken("create_tasks", { items: [{ title: "过期任务", priority: "low" }] }, Date.now() - 1000);
    expect(() => executePreviewedBulkOperation(expiredToken)).toThrow(/expired/);

    await server.close();
  });

  it("supports archive_record, all single delete tools, atomic bulk deletes, and previewed bulk deletes", async () => {
    const { buildResearchMcpServer } = await import("@/lib/mcp-server");
    const { sqlite } = await import("@/lib/db");
    fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
    const server = buildResearchMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await clientTransport.start();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Initialize timeout")), 5000);
      clientTransport.onmessage = (msg) => {
        if ("id" in msg && msg.id === 1) {
          clearTimeout(timer);
          resolve();
        }
      };
      void clientTransport.send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      });
    });

    const structured = (res: Record<string, unknown>) =>
      (res.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const isError = (res: Record<string, unknown>) =>
      Boolean((res.result as { isError?: boolean }).isError);

    let nextId = 10;
    const call = (name: string, args: Record<string, unknown>) => callMcpTool(clientTransport, nextId++, name, args);

    // 1. archive_record & list_records(archived)
    const paperRes = await call("create_record", { type: "papers", data: { title: "MCP 归档测试论文", status: "drafting" } });
    const paperId = String((structured(paperRes).item as Record<string, unknown>).id);
    const archivedRes = await call("archive_record", { type: "papers", id: paperId, archived: true });
    expect((structured(archivedRes).item as Record<string, unknown>).archivedAt).toBeTruthy();

    const activeList = await call("list_records", { type: "papers", query: "MCP 归档测试论文", archived: false });
    expect((structured(activeList).items as unknown[]).length).toBe(0);
    const archivedList = await call("list_records", { type: "papers", query: "MCP 归档测试论文", archived: true });
    expect((structured(archivedList).items as unknown[]).length).toBe(1);

    const restoredRes = await call("archive_record", { type: "papers", id: paperId, archived: false });
    expect((structured(restoredRes).item as Record<string, unknown>).archivedAt).toBeNull();

    // 2. delete_link
    const projectRes = await call("create_record", { type: "projects", data: { title: "MCP 级联删除项目", status: "active" } });
    const projectId = String((structured(projectRes).item as Record<string, unknown>).id);
    const questionRes = await call("create_record", { type: "questions", data: { title: "子研究问题", projectId } });
    const questionId = String((structured(questionRes).item as Record<string, unknown>).id);
    const linkRes = await call("link_records", { sourceType: "projects", sourceId: projectId, targetType: "papers", targetId: paperId, relation: "supports" });
    const linkId = String(structured(linkRes).id);
    const delLinkRes = await call("delete_link", { id: linkId });
    expect(structured(delLinkRes).ok).toBe(true);
    const paperDetailAfterLink = await call("get_record", { type: "papers", id: paperId });
    expect((structured(paperDetailAfterLink).links as unknown[]).length).toBe(0);

    // Re-link and add child task + attachment for cascade delete test
    await call("link_records", { sourceType: "projects", sourceId: projectId, targetType: "papers", targetId: paperId, relation: "supports" });
    const childTaskRes = await call("create_task", { title: "级联清理子任务", priority: "medium", entityType: "projects", entityId: projectId });
    const childTaskId = String((structured(childTaskRes).item as Record<string, unknown>).id);

    const cascadeAttachmentId = crypto.randomUUID();
    const cascadeStorageName = `${cascadeAttachmentId}.txt`;
    const cascadeFilePath = path.join(process.env.UPLOAD_DIR!, cascadeStorageName);
    fs.writeFileSync(cascadeFilePath, "cascade-content");
    sqlite.prepare("INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(cascadeAttachmentId, "projects", projectId, "cascade.txt", cascadeStorageName, "text/plain", 15, "abc", new Date().toISOString());

    const delProjectRes = await call("delete_record", { type: "projects", id: projectId });
    expect(structured(delProjectRes).ok).toBe(true);
    expect(sqlite.prepare("SELECT 1 FROM projects WHERE id = ?").get(projectId)).toBeUndefined();
    expect(sqlite.prepare("SELECT 1 FROM tasks WHERE id = ?").get(childTaskId)).toBeUndefined();
    expect(sqlite.prepare("SELECT 1 FROM attachments WHERE id = ?").get(cascadeAttachmentId)).toBeUndefined();
    expect(fs.existsSync(cascadeFilePath)).toBe(false);
    const qAfter = sqlite.prepare("SELECT project_id FROM research_questions WHERE id = ?").get(questionId) as { project_id: string | null };
    expect(qAfter.project_id).toBeNull();

    // 3. delete_attachment standalone
    const standaloneAttId = crypto.randomUUID();
    const standaloneFile = `${standaloneAttId}.pdf`;
    const standalonePath = path.join(process.env.UPLOAD_DIR!, standaloneFile);
    fs.writeFileSync(standalonePath, "pdf-bytes");
    sqlite.prepare("INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(standaloneAttId, "papers", paperId, "draft.pdf", standaloneFile, "application/pdf", 9, "def", new Date().toISOString());

    const delAttRes = await call("delete_attachment", { id: standaloneAttId });
    expect(structured(delAttRes).ok).toBe(true);
    expect(sqlite.prepare("SELECT 1 FROM attachments WHERE id = ?").get(standaloneAttId)).toBeUndefined();
    expect(fs.existsSync(standalonePath)).toBe(false);

    // 4. delete_task & error on missing id
    const taskRes = await call("create_task", { title: "待删除 MCP 任务", priority: "low" });
    const taskId = String((structured(taskRes).item as Record<string, unknown>).id);
    const delTaskRes = await call("delete_task", { id: taskId });
    expect(structured(delTaskRes).ok).toBe(true);
    expect(sqlite.prepare("SELECT 1 FROM tasks WHERE id = ?").get(taskId)).toBeUndefined();

    const missingTaskRes = await call("delete_task", { id: crypto.randomUUID() });
    expect(isError(missingTaskRes)).toBe(true);

    // 5. delete_inbox_item
    const inboxRes = await call("capture_item", { type: "inbox", title: "待删除 Inbox 想法" });
    const inboxId = String((structured(inboxRes).created as Record<string, unknown>).id);
    const delInboxRes = await call("delete_inbox_item", { id: inboxId });
    expect(structured(delInboxRes).ok).toBe(true);
    const inboxListAfter = await call("list_inbox", { status: "inbox", query: "待删除 Inbox 想法" });
    expect((structured(inboxListAfter).items as unknown[]).length).toBe(0);

    // 6. delete_weekly_review
    const saveReviewRes = await call("save_weekly_review", {
      periodStart: "2026-01-05",
      periodEnd: "2026-01-11",
      reflection: "测试周复盘删除",
    });
    const reviewId = String((structured(saveReviewRes).item as Record<string, unknown>).id);
    const missingArgReview = await call("delete_weekly_review", {});
    expect(isError(missingArgReview)).toBe(true);
    const delReviewByPeriod = await call("delete_weekly_review", { periodStart: "2026-01-05" });
    expect(structured(delReviewByPeriod).id).toBe(reviewId);
    expect(sqlite.prepare("SELECT 1 FROM weekly_reviews WHERE id = ?").get(reviewId)).toBeUndefined();

    // 7. bulk_delete_records atomic rollback + success (including disk attachment preservation on rollback)
    const p1Res = await call("create_record", { type: "papers", data: { title: "批量删除论文 A", status: "idea" } });
    const p2Res = await call("create_record", { type: "papers", data: { title: "批量删除论文 B", status: "idea" } });
    const p1Id = String((structured(p1Res).item as Record<string, unknown>).id);
    const p2Id = String((structured(p2Res).item as Record<string, unknown>).id);

    const bulkAttId = crypto.randomUUID();
    const bulkAttFile = `${bulkAttId}.bin`;
    const bulkAttPath = path.join(process.env.UPLOAD_DIR!, bulkAttFile);
    fs.writeFileSync(bulkAttPath, "keep-until-commit");
    sqlite.prepare("INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(bulkAttId, "papers", p1Id, "keep.bin", bulkAttFile, "application/octet-stream", 17, "ghi", new Date().toISOString());

    const rollbackBulkRecords = await call("bulk_delete_records", { type: "papers", ids: [p1Id, crypto.randomUUID()] });
    expect(isError(rollbackBulkRecords)).toBe(true);
    expect(sqlite.prepare("SELECT 1 FROM papers WHERE id = ?").get(p1Id)).toBeTruthy();
    expect(fs.existsSync(bulkAttPath)).toBe(true);

    const okBulkRecords = await call("bulk_delete_records", { type: "papers", ids: [p1Id, p2Id] });
    expect(structured(okBulkRecords).count).toBe(2);
    expect(sqlite.prepare("SELECT 1 FROM papers WHERE id IN (?, ?)").all(p1Id, p2Id).length).toBe(0);
    expect(fs.existsSync(bulkAttPath)).toBe(false);

    // 8. bulk_delete_tasks atomic rollback + success
    const t1Id = String((structured(await call("create_task", { title: "批量删除任务 1", priority: "medium" })).item as Record<string, unknown>).id);
    const t2Id = String((structured(await call("create_task", { title: "批量删除任务 2", priority: "high" })).item as Record<string, unknown>).id);

    const rollbackBulkTasks = await call("bulk_delete_tasks", { ids: [t1Id, crypto.randomUUID()] });
    expect(isError(rollbackBulkTasks)).toBe(true);
    expect(sqlite.prepare("SELECT 1 FROM tasks WHERE id = ?").get(t1Id)).toBeTruthy();

    const okBulkTasks = await call("bulk_delete_tasks", { ids: [t1Id, t2Id] });
    expect(structured(okBulkTasks).count).toBe(2);
    expect(sqlite.prepare("SELECT 1 FROM tasks WHERE id IN (?, ?)").all(t1Id, t2Id).length).toBe(0);

    // 9. preview_bulk_operation + execute_bulk_operation for delete_records & delete_tasks
    const previewDeleteRecord = await call("preview_bulk_operation", {
      operation: "delete_records",
      type: "papers",
      items: [{ id: paperId }],
    });
    const delRecToken = String(structured(previewDeleteRecord).previewToken);
    const execDelRec = await call("execute_bulk_operation", { previewToken: delRecToken });
    expect(structured(execDelRec).count).toBe(1);
    expect(sqlite.prepare("SELECT 1 FROM papers WHERE id = ?").get(paperId)).toBeUndefined();
    const replayDelRec = await call("execute_bulk_operation", { previewToken: delRecToken });
    expect(isError(replayDelRec)).toBe(true);

    const t3Id = String((structured(await call("create_task", { title: "预览批量删除任务", priority: "low" })).item as Record<string, unknown>).id);
    const previewDeleteTask = await call("preview_bulk_operation", {
      operation: "delete_tasks",
      items: [{ id: t3Id }],
    });
    const delTaskToken = String(structured(previewDeleteTask).previewToken);
    const execDelTask = await call("execute_bulk_operation", { previewToken: delTaskToken });
    expect(structured(execDelTask).count).toBe(1);
    expect(sqlite.prepare("SELECT 1 FROM tasks WHERE id = ?").get(t3Id)).toBeUndefined();

    // 10. Activity logs reflect MCP actor prefix
    const mcpLogs = sqlite.prepare("SELECT summary FROM activity_logs WHERE action = 'delete' AND summary LIKE 'MCP 删除%'").all() as { summary: string }[];
    expect(mcpLogs.length).toBeGreaterThanOrEqual(8);

    await server.close();
  });
});
