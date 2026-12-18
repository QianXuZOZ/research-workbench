import { afterAll, describe, expect, it } from "vitest";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-explore-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");
process.env.MCP_ACCESS_TOKEN = "explore-mcp-secret-token-with-length-over-32";

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function initMcpClient() {
  const { buildResearchMcpServer } = await import("@/lib/mcp-server");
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
        clientInfo: { name: "vitest-explore", version: "1.0.0" },
      },
    });
  });

  return { server, clientTransport };
}

async function callTool(clientTransport: InMemoryTransport, id: number, name: string, args: Record<string, unknown>) {
  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for MCP response ${id} (${name})`)), 5000);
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

describe("explore tree domain, layout, and MCP upload_attachment", () => {
  it("runs full exploration lifecycle via MCP and verifies step context, search, and cascade cleanup", async () => {
    const { sqlite } = await import("@/lib/db");
    const { searchWorkspace } = await import("@/lib/workspace-search");
    const { createRecord, deleteRecord } = await import("@/lib/services/records");
    const { archiveTopic, deleteStep, updateStep } = await import("@/lib/services/explore");
    fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });

    const paper = createRecord("papers", { title: "关联目标论文", status: "idea" });
    const { server, clientTransport } = await initMcpClient();

    // 1. Create topic via MCP
    const createTopicRes = await callTool(clientTransport, 2, "create_topic", {
      title: "构网型变流器暂态同步控制探索",
      summary: "并行验证三种阻尼增强思路",
      targetVenue: "IEEE TPWRS",
      linkedPaperId: paper.id,
    });
    const topic = (createTopicRes.result as { structuredContent: { item: Record<string, unknown> } }).structuredContent.item;
    const topicId = String(topic.id);
    expect(topic.title).toBe("构网型变流器暂态同步控制探索");

    // 2. Add 2 parallel root steps
    const addRootRes = await callTool(clientTransport, 3, "add_child_steps", {
      topicId,
      steps: [
        { title: "路线A：虚拟阻尼自适应", goal: "降低故障恢复超调", plan: "MATLAB 搭建三机系统模型", successCriteria: "超调 < 5%" },
        { title: "路线B：纯滑模切换", goal: "强鲁棒抑振", plan: "设计固定增益滑模面", successCriteria: "无高频抖振" },
      ],
    });
    const rootSteps = (addRootRes.result as { structuredContent: { items: Record<string, unknown>[] } }).structuredContent.items;
    expect(rootSteps.length).toBe(2);
    const stepAId = String(rootSteps[0].id);
    const stepBId = String(rootSteps[1].id);
    expect(rootSteps[0].createdBy).toBe("ai");

    // 3. Record results on both (including append)
    const resA = await callTool(clientTransport, 4, "record_step_result", {
      stepId: stepAId,
      result: "超调量降至 3.4%，恢复时间 0.16s。",
      feasibility: "high",
      feasibilityReason: "满足全部判据且参数灵敏度低",
      evidence: "sim/vsg_damping.slx",
    });
    const updatedA = (resA.result as { structuredContent: { item: Record<string, unknown> } }).structuredContent.item;
    expect(updatedA.feasibility).toBe("high");
    expect(updatedA.feasibilityBy).toBe("ai");

    await callTool(clientTransport, 5, "record_step_result", {
      stepId: stepAId,
      result: "补充强电网工况复测通过。",
      feasibility: "high",
      append: true,
    });

    await callTool(clientTransport, 6, "record_step_result", {
      stepId: stepBId,
      result: "高频抖振超标，电感谐波恶化。",
      feasibility: "rejected",
      feasibilityReason: "THD 超出 5% 上限",
      decision: "prune",
    });

    // 4. Add parallel child steps under A
    const addChildRes = await callTool(clientTransport, 7, "add_child_steps", {
      topicId,
      parentStepId: stepAId,
      steps: [
        { title: "A1：弱电网 SCR=1.2 边界测试", goal: "验证低短路比鲁棒性" },
        { title: "A2：多机并联交互抑制", goal: "验证两台并网协同" },
      ],
    });
    const childSteps = (addChildRes.result as { structuredContent: { items: Record<string, unknown>[] } }).structuredContent.items;
    const stepA1Id = String(childSteps[0].id);
    const stepA2Id = String(childSteps[1].id);

    // 5. Cross-branch link between A1 and A2
    await callTool(clientTransport, 8, "link_records", {
      sourceType: "steps",
      sourceId: stepA1Id,
      targetType: "steps",
      targetId: stepA2Id,
      relation: "merges",
    });

    // 6. Upload PNG & Data URI attachments via MCP upload_attachment
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const uploadRes = await callTool(clientTransport, 9, "upload_attachment", {
      entityType: "steps",
      entityId: stepA1Id,
      filename: "wave_plot.png",
      contentBase64: pngBytes.toString("base64"),
      label: "SCR=1.2 波形图",
    });
    expect((uploadRes.result as { isError?: boolean }).isError).not.toBe(true);
    const att = (uploadRes.result as { structuredContent: { item: Record<string, unknown> } }).structuredContent.item;
    expect(att.sha256).toBe(createHash("sha256").update(pngBytes).digest("hex"));
    expect(String(att.previewUrl)).toContain("?inline=1");

    const attRow = sqlite.prepare("SELECT storage_name FROM attachments WHERE id = ?").get(String(att.id)) as { storage_name: string };
    expect(fs.existsSync(path.join(process.env.UPLOAD_DIR!, attRow.storage_name))).toBe(true);

    // 7. get_topic_tree compact vs full
    const compactTreeRes = await callTool(clientTransport, 10, "get_topic_tree", { topicId, includeContent: false });
    const compactTree = (compactTreeRes.result as { structuredContent: { steps: Record<string, unknown>[]; summary: Record<string, number>; links: unknown[] } }).structuredContent;
    expect(compactTree.summary.total).toBe(4);
    expect(compactTree.summary.high).toBe(1);
    expect(compactTree.summary.rejected).toBe(1);
    expect(compactTree.links.length).toBe(1);
    const compactA = compactTree.steps.find((s) => s.id === stepAId)!;
    expect(compactA.plan).toBeUndefined();
    expect(compactA.hasPlan).toBe(true);
    expect(compactA.hasResult).toBe(true);

    // 8. get_step_context
    const ctxRes = await callTool(clientTransport, 11, "get_step_context", { stepId: stepA1Id });
    const ctx = (ctxRes.result as {
      structuredContent: {
        ancestors: { id: string; result: string }[];
        siblings: { id: string }[];
        rejectedLessons: { id: string }[];
        attachments: { id: string }[];
        links: { id: string }[];
      };
    }).structuredContent;
    expect(ctx.ancestors.map((a) => a.id)).toEqual([stepAId]);
    expect(ctx.ancestors[0].result).toContain("补充强电网工况复测通过");
    expect(ctx.siblings.map((s) => s.id)).toEqual([stepA2Id]);
    expect(ctx.rejectedLessons.map((l) => l.id)).toContain(stepBId);
    expect(ctx.attachments.length).toBe(1);
    expect(ctx.links.length).toBe(1);

    // 9. list_topics stats
    const listRes = await callTool(clientTransport, 12, "list_topics", {});
    const listed = (listRes.result as { structuredContent: { items: { id: string; stats: { total: number; high: number } }[] } }).structuredContent.items;
    expect(listed.find((t) => t.id === topicId)?.stats.total).toBe(4);
    expect(listed.find((t) => t.id === topicId)?.stats.high).toBe(1);

    // 10. Cycle rejection on updateStep
    expect(() => updateStep(stepAId, { parentId: stepA1Id })).toThrow(/自身或子步骤/);

    // 11. Deleting linked paper nullifies linked_paper_id without deleting topic
    deleteRecord("papers", paper.id as string);
    const topicAfterPaperDel = sqlite.prepare("SELECT linked_paper_id FROM research_topics WHERE id = ?").get(topicId) as { linked_paper_id: string | null };
    expect(topicAfterPaperDel.linked_paper_id).toBeNull();

    // 12. Archive removes topic & steps from search; restore brings them back
    expect(searchWorkspace("虚拟阻尼自适应").length).toBeGreaterThanOrEqual(1);
    archiveTopic(topicId, true);
    expect(searchWorkspace("虚拟阻尼自适应")).toEqual([]);
    archiveTopic(topicId, false);
    expect(searchWorkspace("虚拟阻尼自适应").length).toBeGreaterThanOrEqual(1);

    // 13. Non-cascade delete promotes direct children
    const midStep = await callTool(clientTransport, 13, "add_child_steps", {
      topicId,
      parentStepId: stepA2Id,
      steps: [{ title: "A2-1：待上移子步骤" }],
    });
    const midChildId = String((midStep.result as { structuredContent: { items: { id: string }[] } }).structuredContent.items[0].id);
    const nonCascadeDel = deleteStep(stepA2Id, { cascade: false });
    expect(nonCascadeDel.promotedCount).toBe(1);
    const promotedRow = sqlite.prepare("SELECT parent_id FROM research_steps WHERE id = ?").get(midChildId) as { parent_id: string | null };
    expect(promotedRow.parent_id).toBe(stepAId);

    // 14. Cascade delete removes subtree and attachment files on disk
    const cascadeDel = deleteStep(stepAId, { cascade: true });
    expect(cascadeDel.deletedIds).toContain(stepA1Id);
    expect(fs.existsSync(path.join(process.env.UPLOAD_DIR!, attRow.storage_name))).toBe(false);

    // 15. Validation errors on upload_attachment (unsupported ext, invalid base64, too large, missing entity)
    const badExt = await callTool(clientTransport, 14, "upload_attachment", {
      entityType: "topics",
      entityId: topicId,
      filename: "malware.exe",
      contentBase64: Buffer.from("abc").toString("base64"),
    });
    expect((badExt.result as { isError?: boolean }).isError).toBe(true);

    const badB64 = await callTool(clientTransport, 15, "upload_attachment", {
      entityType: "topics",
      entityId: topicId,
      filename: "test.txt",
      contentBase64: "not-valid-base64!!!",
    });
    expect((badB64.result as { isError?: boolean }).isError).toBe(true);

    const prevMax = process.env.MCP_MAX_UPLOAD_MB;
    process.env.MCP_MAX_UPLOAD_MB = "1";
    const oversized = await callTool(clientTransport, 16, "upload_attachment", {
      entityType: "topics",
      entityId: topicId,
      filename: "big.txt",
      contentBase64: Buffer.alloc(1024 * 1024 + 64, 65).toString("base64"),
    });
    expect((oversized.result as { isError?: boolean }).isError).toBe(true);
    if (prevMax === undefined) delete process.env.MCP_MAX_UPLOAD_MB;
    else process.env.MCP_MAX_UPLOAD_MB = prevMax;

    const missingEntity = await callTool(clientTransport, 17, "upload_attachment", {
      entityType: "steps",
      entityId: crypto.randomUUID(),
      filename: "plot.png",
      contentBase64: `data:image/png;base64,${pngBytes.toString("base64")}`,
    });
    expect((missingEntity.result as { isError?: boolean }).isError).toBe(true);

    // 16. Delete topic via MCP
    const delTopicRes = await callTool(clientTransport, 18, "delete_topic", { topicId });
    expect((delTopicRes.result as { isError?: boolean }).isError).not.toBe(true);

    await server.close();
  });

  it("computes non-overlapping tree layouts for LR/TB, filtering, collapse, and cross links", async () => {
    const { computeExploreLayout, TOPIC_ROOT_ID } = await import("@/lib/explore-layout");
    const base = {
      topicId: "t1",
      goal: null,
      status: "done" as const,
      feasibilityReason: null,
      feasibilityBy: null,
      inPaperOutline: false,
      outlineSection: null,
      createdBy: "user" as const,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };

    const steps = [
      { ...base, id: "s1", parentId: null, sortOrder: 0, title: "高可行根", feasibility: "high" as const, decision: "expand" as const },
      { ...base, id: "s2", parentId: null, sortOrder: 1, title: "剪枝根", feasibility: "rejected" as const, decision: "prune" as const },
      { ...base, id: "s1a", parentId: "s1", sortOrder: 0, title: "子步骤1", feasibility: "medium" as const, decision: "pending" as const },
      { ...base, id: "s1b", parentId: "s1", sortOrder: 1, title: "子步骤2", feasibility: "low" as const, decision: "hold" as const },
      { ...base, id: "orphan", parentId: "missing-parent", sortOrder: 2, title: "孤儿恢复", feasibility: "unknown" as const, decision: "pending" as const },
    ];
    const links = [
      { id: "l1", sourceType: "steps", sourceId: "s1a", targetType: "steps", targetId: "s1b", relation: "merges", createdAt: "2026-01-01T00:00:00Z" },
    ];

    for (const orientation of ["lr", "tb"] as const) {
      const res = computeExploreLayout({
        topicTitle: "测试题目",
        steps,
        links,
        collapsedIds: new Set(),
        filterMode: "all",
        orientation,
      });
      expect(res.nodes.length).toBe(6);
      expect(res.edges.length).toBe(5);
      expect(res.crossEdges.length).toBe(1);
      // Orphan recovered under TOPIC_ROOT_ID
      expect(res.edges.some((e) => e.source === TOPIC_ROOT_ID && e.target === "orphan")).toBe(true);
      // Pairwise non-overlapping check
      for (let i = 0; i < res.nodes.length; i++) {
        for (let j = i + 1; j < res.nodes.length; j++) {
          const a = res.nodes[i];
          const b = res.nodes[j];
          const overlapX = a.x < b.x + b.width && a.x + a.width > b.x;
          const overlapY = a.y < b.y + b.height && a.y + a.height > b.y;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    }

    // Collapse hides descendants & omits crossEdge when one endpoint is hidden
    const collapsed = computeExploreLayout({
      topicTitle: "测试题目",
      steps,
      links,
      collapsedIds: new Set(["s1"]),
      filterMode: "all",
      orientation: "lr",
    });
    const s1Node = collapsed.nodes.find((n) => n.id === "s1")!;
    expect(s1Node.collapsed).toBe(true);
    expect(s1Node.hiddenDescendantCount).toBe(2);
    expect(collapsed.crossEdges.length).toBe(0);

    // Filter "active" hides pruned branch
    const activeOnly = computeExploreLayout({
      topicTitle: "测试题目",
      steps,
      links,
      collapsedIds: new Set(),
      filterMode: "active",
      orientation: "lr",
    });
    expect(activeOnly.nodes.some((n) => n.id === "s2")).toBe(false);
    expect(activeOnly.hiddenByFilterCount).toBe(1);

    // Filter "promising" keeps high/medium and their ancestor
    const promisingOnly = computeExploreLayout({
      topicTitle: "测试题目",
      steps,
      links,
      collapsedIds: new Set(),
      filterMode: "promising",
      orientation: "lr",
    });
    expect(promisingOnly.nodes.map((n) => n.id)).toEqual([TOPIC_ROOT_ID, "s1", "s1a"]);
  });
});
