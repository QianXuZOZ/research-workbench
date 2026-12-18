import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "research-workbench-mcp-auth-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.MCP_PUBLIC_ORIGIN = "https://lab.example.test";

let authorizeMcpRequest: typeof import("../lib/mcp-auth").authorizeMcpRequest;
let requiredScopeForMcpRequest: typeof import("../lib/mcp-auth").requiredScopeForMcpRequest;
let requiredScopesForMcpRequest: typeof import("../lib/mcp-auth").requiredScopesForMcpRequest;

describe("MCP bearer authentication", () => {
  beforeAll(async () => {
    fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
    const auth = await import("../lib/mcp-auth");
    authorizeMcpRequest = auth.authorizeMcpRequest;
    requiredScopeForMcpRequest = auth.requiredScopeForMcpRequest;
    requiredScopesForMcpRequest = auth.requiredScopesForMcpRequest;
  });

  afterAll(async () => {
    const { sqlite } = await import("../lib/db");
    sqlite.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("rejects requests without a bearer token and advertises OAuth metadata", () => {
    const previous = process.env.MCP_ACCESS_TOKEN;
    delete process.env.MCP_ACCESS_TOKEN;
    const result = authorizeMcpRequest(new Request("https://lab.example.test/mcp"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
      expect(result.response.headers.get("www-authenticate")).toContain("oauth-protected-resource");
    }
    process.env.MCP_ACCESS_TOKEN = previous;
  });

  it("accepts only the configured static bearer token", () => {
    const previous = process.env.MCP_ACCESS_TOKEN;
    process.env.MCP_ACCESS_TOKEN = "a".repeat(48);
    const bad = authorizeMcpRequest(new Request("https://lab.example.test/mcp", { headers: { authorization: "Bearer wrong" } }));
    expect(bad.ok).toBe(false);
    const goodWrite = authorizeMcpRequest(new Request("https://lab.example.test/mcp", { headers: { authorization: `Bearer ${"a".repeat(48)}` } }), "workbench.write");
    expect(goodWrite.ok).toBe(true);
    const goodDelete = authorizeMcpRequest(new Request("https://lab.example.test/mcp", { headers: { authorization: `Bearer ${"a".repeat(48)}` } }), "workbench.delete");
    expect(goodDelete.ok).toBe(true);
    if (goodDelete.ok) {
      expect(goodDelete.auth.scopes).toContain("workbench.delete");
    }
    process.env.MCP_ACCESS_TOKEN = previous;
  });

  it("enforces separate write and delete scopes including bulk operations and batches", async () => {
    const previous = process.env.MCP_ACCESS_TOKEN;
    process.env.MCP_ACCESS_TOKEN = "a".repeat(48);
    const { makePreviewToken } = await import("../lib/mcp-server");

    const readRequest = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_focus", arguments: {} } }),
    });
    const writeRequest = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "capture_item", arguments: {} } }),
    });
    const archiveRequest = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "archive_record", arguments: {} } }),
    });
    expect(await requiredScopeForMcpRequest(readRequest)).toBe("workbench.read");
    expect(await requiredScopeForMcpRequest(writeRequest)).toBe("workbench.write");
    expect(await requiredScopeForMcpRequest(archiveRequest)).toBe("workbench.write");

    for (const toolName of [
      "list_topics",
      "get_topic_tree",
      "get_step_context",
    ]) {
      const req = new Request("https://lab.example.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 30, method: "tools/call", params: { name: toolName, arguments: {} } }),
      });
      expect(await requiredScopeForMcpRequest(req)).toBe("workbench.read");
    }

    for (const toolName of [
      "create_topic",
      "update_topic",
      "add_child_steps",
      "update_step",
      "record_step_result",
      "upload_attachment",
    ]) {
      const req = new Request("https://lab.example.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: toolName, arguments: {} } }),
      });
      expect(await requiredScopeForMcpRequest(req)).toBe("workbench.write");
    }

    for (const toolName of [
      "delete_record",
      "delete_task",
      "delete_link",
      "delete_inbox_item",
      "delete_attachment",
      "delete_weekly_review",
      "bulk_delete_records",
      "bulk_delete_tasks",
      "delete_topic",
      "delete_step",
    ]) {
      const req = new Request("https://lab.example.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: toolName, arguments: {} } }),
      });
      expect(await requiredScopeForMcpRequest(req)).toBe("workbench.delete");
    }

    const previewWriteReq = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "preview_bulk_operation", arguments: { operation: "create_tasks" } } }),
    });
    const previewDeleteRecordsReq = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "preview_bulk_operation", arguments: { operation: "delete_records" } } }),
    });
    const previewDeleteTasksReq = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "preview_bulk_operation", arguments: { operation: "delete_tasks" } } }),
    });
    expect(await requiredScopeForMcpRequest(previewWriteReq)).toBe("workbench.write");
    expect(await requiredScopeForMcpRequest(previewDeleteRecordsReq)).toBe("workbench.delete");
    expect(await requiredScopeForMcpRequest(previewDeleteTasksReq)).toBe("workbench.delete");

    const execWriteToken = makePreviewToken("create_tasks", { items: [] });
    const execDeleteRecordsToken = makePreviewToken("delete_records", { type: "papers", items: [] });
    const execDeleteTasksToken = makePreviewToken("delete_tasks", { items: [] });
    expect(await requiredScopeForMcpRequest(new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "execute_bulk_operation", arguments: { previewToken: execWriteToken } } }),
    }))).toBe("workbench.write");
    expect(await requiredScopeForMcpRequest(new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "execute_bulk_operation", arguments: { previewToken: execDeleteRecordsToken } } }),
    }))).toBe("workbench.delete");
    expect(await requiredScopeForMcpRequest(new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "execute_bulk_operation", arguments: { previewToken: execDeleteTasksToken } } }),
    }))).toBe("workbench.delete");

    const batchReq = new Request("https://lab.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "create_task", arguments: {} } },
        { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "delete_record", arguments: {} } },
      ]),
    });
    expect(await requiredScopesForMcpRequest(batchReq)).toEqual(["workbench.write", "workbench.delete"]);

    process.env.MCP_ACCESS_TOKEN = previous;
  });

  it("keeps MCP tool annotations and read/write/delete scope mapping in sync", async () => {
    const { InMemoryTransport } = await import("@modelcontextprotocol/server");
    const { buildResearchMcpServer } = await import("../lib/mcp-server");
    const server = buildResearchMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await clientTransport.start();

    const listResponse = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("tools/list timeout")), 5000);
      clientTransport.onmessage = (msg) => {
        if ("id" in msg && msg.id === 1) {
          void clientTransport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
          void clientTransport.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        } else if ("id" in msg && msg.id === 2) {
          clearTimeout(timer);
          resolve(msg as unknown as Record<string, unknown>);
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

    const tools = (listResponse.result as { tools: { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }[] }).tools;
    expect(tools.length).toBeGreaterThan(20);

    for (const tool of tools) {
      const req = new Request("https://lab.example.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: tool.name, arguments: {} } }),
      });
      const scope = await requiredScopeForMcpRequest(req);
      if (tool.annotations?.readOnlyHint === true) {
        expect(scope).toBe("workbench.read");
      } else if (tool.name.startsWith("delete_") || tool.name.startsWith("bulk_delete_")) {
        expect(scope).toBe("workbench.delete");
        expect(tool.annotations?.destructiveHint).toBe(true);
        expect(tool.annotations?.readOnlyHint).toBe(false);
      } else {
        expect(scope).toBe("workbench.write");
      }
    }

    await server.close();
  });
});
