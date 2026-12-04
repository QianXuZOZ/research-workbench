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
});
