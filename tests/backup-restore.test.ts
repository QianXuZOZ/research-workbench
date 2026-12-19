import { afterAll, describe, expect, it } from "vitest";
import AdmZip from "adm-zip";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-restore-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("backup export and staged atomic restore", () => {
  it("exports and restores v4 backup (records, explore tree, workflow_v1, settings, attachments) while keeping OAuth excluded", async () => {
    const { sqlite } = await import("@/lib/db");
    const { createRecord, archiveRecord } = await import("@/lib/services/records");
    const { createTopic, addChildSteps } = await import("@/lib/services/explore");
    const { BACKUP_SCHEMA_VERSION, createBackupBuffer, restoreBackupFromZip } = await import("@/lib/backup");
    const { searchIndexHits } = await import("@/lib/search");
    const { searchWorkspace } = await import("@/lib/workspace-search");
    const { saveAppSettings, getAllSettings, rotateCalendarToken, getOrCreateMcpPreviewSecret } = await import("@/lib/app-settings");
    const { saveWeeklyReview } = await import("@/lib/weekly-review");

    expect(BACKUP_SCHEMA_VERSION).toBe(4);

    fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
    rotateCalendarToken();
    getOrCreateMcpPreviewSecret();
    saveAppSettings({ workbenchName: "备份工作台", displayName: "备份用户", institution: "电力院", researchDirection: "微电网", timezone: "Asia/Shanghai" });
    const activeProj = createRecord("projects", { title: "有效恢复项目", status: "active" });
    const archivedProj = createRecord("projects", { title: "已归档恢复项目", status: "completed" });
    archiveRecord("projects", archivedProj.id as string, true);

    const topic = createTopic({ title: "恢复验证探索题目", summary: "探索树恢复测试" });
    const rootSteps = addChildSteps({ topicId: topic.id, steps: [{ title: "父步骤路线" }] });
    addChildSteps({ topicId: topic.id, parentStepId: rootSteps.items[0].id, steps: [{ title: "子步骤验证" }] });

    const now = new Date().toISOString();
    const inboxId = crypto.randomUUID();
    sqlite.prepare("INSERT INTO inbox_items (id,title,body,kind,source_url,status,created_at,updated_at) VALUES (?,?,?,?,?,'inbox',?,?)")
      .run(inboxId, "恢复验证待办想法", "备份内容说明", "note", null, now, now);
    saveWeeklyReview({ periodStart: "2026-12-01", periodEnd: "2026-12-07", reflection: "周度复盘摘要", nextFocus: "推进论文定稿" }, "web");

    const attId = crypto.randomUUID();
    const storageName = `${attId}.pdf`;
    const attBytes = Buffer.from("pdf-payload-restore-test");
    fs.writeFileSync(path.join(process.env.UPLOAD_DIR!, storageName), attBytes);
    sqlite.prepare("INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(attId, "projects", activeProj.id, "report.pdf", storageName, "application/pdf", attBytes.length, createHash("sha256").update(attBytes).digest("hex"), now);

    const zipBuffer = await createBackupBuffer();
    const exportedJson = JSON.parse(new AdmZip(zipBuffer).readAsText("data.json")) as { schemaVersion: number; tables: Record<string, unknown[]> };
    expect(exportedJson.schemaVersion).toBe(4);
    expect(exportedJson.tables.oauth_tokens).toBeUndefined();
    expect(exportedJson.tables.oauth_authorization_codes).toBeUndefined();
    const exportedSettingKeys = (exportedJson.tables.settings as { key: string }[]).map((row) => row.key);
    expect(exportedSettingKeys).not.toContain("calendarToken");
    expect(exportedSettingKeys).not.toContain("mcpPreviewSecret");
    expect(exportedJson.tables.inbox_items?.length).toBe(1);
    expect(exportedJson.tables.weekly_reviews?.length).toBe(1);
    expect(exportedJson.tables.research_topics?.length).toBe(1);
    expect(exportedJson.tables.research_steps?.length).toBe(2);

    // Reject restore into non-empty instance
    expect(() => restoreBackupFromZip(zipBuffer)).toThrow(/空白实例/);

    // Simulate fresh empty instance with pre-saved settings
    sqlite.exec("DELETE FROM research_steps; DELETE FROM research_topics; DELETE FROM projects; DELETE FROM attachments; DELETE FROM activity_logs; DELETE FROM search_index; DELETE FROM inbox_items; DELETE FROM weekly_reviews;");
    fs.rmSync(path.join(process.env.UPLOAD_DIR!, storageName), { force: true });
    saveAppSettings({ workbenchName: "默认工作台", displayName: "新实例默认名称", institution: "", researchDirection: "电力系统", timezone: "UTC" });

    const res = restoreBackupFromZip(zipBuffer);
    expect(res.ok).toBe(true);
    expect(getAllSettings().displayName).toBe("备份用户");
    expect(getAllSettings().workbenchName).toBe("备份工作台");
    expect(fs.readFileSync(path.join(process.env.UPLOAD_DIR!, storageName)).equals(attBytes)).toBe(true);
    expect(searchIndexHits("有效恢复项目").length).toBe(1);
    expect(searchIndexHits("已归档恢复项目")).toEqual([]);
    expect(searchIndexHits("恢复验证探索题目").length).toBe(1);
    expect(searchIndexHits("子步骤验证").length).toBe(1);
    expect(searchWorkspace("恢复验证待办想法").length).toBe(1);
    expect(searchWorkspace("周度复盘摘要").length).toBe(1);
  });

  it("still restores legacy v3 backup and rejects tampered checksums", async () => {
    const { sqlite } = await import("@/lib/db");
    const { restoreBackupFromZip } = await import("@/lib/backup");

    sqlite.exec("DELETE FROM research_steps; DELETE FROM research_topics; DELETE FROM projects; DELETE FROM attachments; DELETE FROM activity_logs; DELETE FROM search_index; DELETE FROM inbox_items; DELETE FROM weekly_reviews;");

    const v3Payload = Buffer.from(JSON.stringify({
      schemaVersion: 3,
      tables: {
        projects: [{ id: crypto.randomUUID(), title: "旧版兼容项目", status: "active", progress: 0, risk: "normal", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" }],
      },
    }));
    const v3Zip = new AdmZip();
    v3Zip.addFile("data.json", v3Payload);
    v3Zip.addFile("manifest.json", Buffer.from(JSON.stringify({
      schemaVersion: 3,
      files: [{ path: "data.json", sha256: createHash("sha256").update(v3Payload).digest("hex") }],
    })));
    expect(restoreBackupFromZip(v3Zip.toBuffer()).ok).toBe(true);

    sqlite.exec("DELETE FROM research_steps; DELETE FROM research_topics; DELETE FROM projects; DELETE FROM attachments; DELETE FROM activity_logs; DELETE FROM search_index; DELETE FROM inbox_items; DELETE FROM weekly_reviews;");

    const badManifestZip = new AdmZip();
    badManifestZip.addFile("data.json", Buffer.from(JSON.stringify({ schemaVersion: 4, tables: {} })));
    badManifestZip.addFile("manifest.json", Buffer.from(JSON.stringify({ schemaVersion: 4, files: [] })));
    expect(() => restoreBackupFromZip(badManifestZip.toBuffer())).toThrow(/data\.json/);

    const badHashZip = new AdmZip();
    badHashZip.addFile("data.json", Buffer.from(JSON.stringify({ schemaVersion: 4, tables: {} })));
    badHashZip.addFile("manifest.json", Buffer.from(JSON.stringify({ schemaVersion: 4, files: [{ path: "data.json", sha256: "0".repeat(64) }] })));
    expect(() => restoreBackupFromZip(badHashZip.toBuffer())).toThrow(/校验失败/);
  });
});
