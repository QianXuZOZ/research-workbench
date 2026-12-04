import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-services-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("domain services, disambiguated labels, revisions, and cascades", () => {
  it("disambiguates status labels per module", async () => {
    const { getStatusLabel } = await import("@/lib/module-config");
    expect(getStatusLabel("papers", "published")).toBe("已发表");
    expect(getStatusLabel("patents", "published")).toBe("已公开");
    expect(getStatusLabel("papers", "rejected")).toBe("退稿");
    expect(getStatusLabel("patents", "rejected")).toBe("驳回");
    expect(getStatusLabel("hypotheses", "rejected")).toBe("否定");
    expect(getStatusLabel("projects", "completed")).toBe("已结项");
    expect(getStatusLabel("growth", "completed")).toBe("已完成");
  });

  it("supports CRUD, pagination, archive search sync, revision restore, and clean cascade delete", async () => {
    const { createRecord, updateRecord, archiveRecord, restoreRecordRevision, deleteRecord } = await import("@/lib/services/records");
    const { getRecordDetailData, listRecordPage } = await import("@/lib/record-data");
    const { createTask } = await import("@/lib/services/tasks");
    const { listTaskItems } = await import("@/lib/task-data");
    const { createLink } = await import("@/lib/services/links");
    const { searchIndexHits } = await import("@/lib/search");
    const { sqlite } = await import("@/lib/db");

    const project = createRecord("projects", { title: "新能源并网保护专项", status: "active", progress: 20 });
    const question = createRecord("questions", { title: "弱电网暂态阻抗特性", projectId: project.id as string });
    const updatedQ = updateRecord("questions", question.id as string, { title: "弱电网暂态阻抗特性（修订）" });
    expect(updatedQ.title).toBe("弱电网暂态阻抗特性（修订）");

    const detailAfterEdit = getRecordDetailData("questions", question.id as string);
    expect(detailAfterEdit).not.toBeNull();
    expect(detailAfterEdit!.parentSummaries.projectId?.title).toBe("新能源并网保护专项");
    expect(detailAfterEdit!.revisions.length).toBe(1);

    const rolledBack = restoreRecordRevision("questions", question.id as string, detailAfterEdit!.revisions[0].id);
    expect(rolledBack.title).toBe("弱电网暂态阻抗特性");

    // Archive removes from search index; unarchive restores it.
    archiveRecord("questions", question.id as string, true);
    expect(searchIndexHits("弱电网暂态").some((hit) => hit.entityId === question.id)).toBe(false);
    archiveRecord("questions", question.id as string, false);
    expect(searchIndexHits("弱电网暂态").some((hit) => hit.entityId === question.id)).toBe(true);

    // Pagination
    const page1 = listRecordPage("projects", { limit: 1, offset: 0 });
    expect(page1.total).toBe(1);
    expect(page1.items.length).toBe(1);

    // Tasks & task links
    const overdueTask = createTask({ title: "核对故障仿真波形", priority: "high", dueAt: "2020-01-01", entityType: "projects", entityId: project.id });
    expect(overdueTask.due_at).toBe("2020-01-01");
    expect(overdueTask.entityTitle).toBe("新能源并网保护专项");
    expect(listTaskItems({ filter: "overdue" }).some((t) => t.id === overdueTask.id)).toBe(true);

    const paper = createRecord("papers", { title: "构网型变流器暂态分析", status: "drafting" });
    createLink({ sourceType: "papers", sourceId: paper.id as string, targetType: "tasks", targetId: overdueTask.id, relation: "tracked-by" });
    const paperDetail = getRecordDetailData("papers", paper.id as string);
    expect(paperDetail).not.toBeNull();
    expect(paperDetail!.links[0]?.otherTitle).toBe("核对故障仿真波形");
    expect(paperDetail!.links[0]?.otherPath).toBe("/tasks");

    // Delete project cascades tasks, revisions, search_index, and nullifies child question's project_id.
    deleteRecord("projects", project.id as string);
    expect(searchIndexHits("核对故障仿真波形")).toEqual([]);
    const qRow = sqlite.prepare("SELECT project_id FROM research_questions WHERE id = ?").get(question.id) as { project_id: string | null };
    expect(qRow.project_id).toBeNull();
    const linkCount = (sqlite.prepare("SELECT COUNT(*) AS c FROM research_links WHERE target_id = ?").get(overdueTask.id) as { c: number }).c;
    expect(linkCount).toBe(0);
  });

  it("rejects invalid parent references and honors saved DB timezone", async () => {
    const { createRecord } = await import("@/lib/services/records");
    const { saveAppSettings, getAppTimeZone } = await import("@/lib/app-settings");

    expect(() => createRecord("questions", { title: "无有效父项目", projectId: crypto.randomUUID() })).toThrow();

    saveAppSettings({ displayName: "测试研究员", institution: "实验室", researchDirection: "继电保护", timezone: "UTC" });
    expect(getAppTimeZone()).toBe("UTC");
  });
});
