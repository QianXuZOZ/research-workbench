import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { calendarDateInTimeZone } from "@/lib/utils";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-telemetry-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("dashboard telemetry and 24-week heatmap aggregation", () => {
  it("aggregates login attempts, MCP edits, tasks, runs, findings, and streak days accurately", async () => {
    const { sqlite } = await import("@/lib/db");
    const { getDashboardData } = await import("@/lib/dashboard-data");

    const tz = "Asia/Hong_Kong";
    const now = new Date();
    const today = calendarDateInTimeZone(now, tz);
    const yesterday = calendarDateInTimeZone(new Date(now.getTime() - 86400_000), tz);

    const todayNoon = `${today}T04:00:00.000Z`;
    const yesterdayNoon = `${yesterday}T04:00:00.000Z`;

    const insertLog = sqlite.prepare(
      "INSERT INTO activity_logs (id, action, entity_type, entity_id, summary, details, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
    );
    insertLog.run("log-1", "login", "auth", "admin-1", "登录工作台：admin@example.com", todayNoon);
    insertLog.run("log-2", "login_failed", "auth", null, "登录失败尝试：bad@example.com", todayNoon);
    insertLog.run("log-3", "create", "projects", "p-1", "新建项目：电网仿真", todayNoon);
    insertLog.run("log-4", "update", "papers", "paper-1", "MCP 更新论文成果：Grid Paper", yesterdayNoon);

    sqlite
      .prepare(
        "INSERT INTO tasks (id, title, kind, status, priority, completed_at, progress, created_at, updated_at) VALUES (?, ?, 'task', 'done', 'high', ?, 100, ?, ?)",
      )
      .run("task-1", "完成仿真校验", todayNoon, yesterdayNoon, todayNoon);

    sqlite
      .prepare(
        "INSERT INTO experiment_runs (id, title, status, run_at, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, ?)",
      )
      .run("run-1", "Run #1", yesterday, yesterdayNoon, yesterdayNoon);

    sqlite
      .prepare(
        "INSERT INTO findings (id, title, status, confidence, created_at, updated_at) VALUES (?, ?, 'verified', 85, ?, ?)",
      )
      .run("finding-1", "谐波抑制率提升", todayNoon, todayNoon);

    const data = getDashboardData(tz);
    expect(data.today).toBe(today);

    expect(data.telemetry.access.series30d).toHaveLength(30);
    expect(data.telemetry.edits.series30d).toHaveLength(30);
    expect(data.telemetry.progress.series30d).toHaveLength(30);

    expect(data.telemetry.access.logins30d).toBe(1);
    expect(data.telemetry.access.failedLogins30d).toBe(1);
    expect(data.telemetry.access.mcpActions30d).toBe(1);
    expect(data.telemetry.access.activeDays30d).toBe(2);

    expect(data.telemetry.edits.created30d).toBe(1);
    expect(data.telemetry.edits.updated30d).toBe(1);
    expect(data.telemetry.edits.total30d).toBe(2);
    expect(data.telemetry.edits.mcpSharePct).toBe(50);

    expect(data.telemetry.progress.tasksCompleted30d).toBe(1);
    expect(data.telemetry.progress.runs30d).toBe(1);
    expect(data.telemetry.progress.findings30d).toBe(1);
    expect(data.telemetry.progress.total30d).toBe(3);
    expect(data.telemetry.streakDays).toBe(2);

    const days = data.telemetry.heatmap.days;
    expect(days.length).toBeGreaterThanOrEqual(23 * 7 + 1);
    expect(days.length).toBeLessThanOrEqual(24 * 7);
    expect(new Date(`${days[0].date}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(days[days.length - 1].date).toBe(today);

    expect(data.activity.some((row) => row.action === "login" || row.action === "login_failed")).toBe(false);
    expect(data.activity.some((row) => row.id === "log-3")).toBe(true);
  });
});
