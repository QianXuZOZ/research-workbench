import { getAppTimeZone } from "@/lib/app-settings";
import { sqlite } from "@/lib/db";
import { getPromotionOverview } from "@/lib/promotion";
import { resolveEntityTitle } from "@/lib/services/links";
import { calendarDateInTimeZone } from "@/lib/utils";

export type TelemetryDay = {
  date: string;
  weekStart: string;
  total: number;
  edits: number;
  outputs: number;
  access: number;
  logins: number;
  mcpWrites: number;
  tasksCompleted: number;
  runsCount: number;
  findingsCount: number;
};

export type DashboardTelemetry = {
  windowDays: number;
  weeks: number;
  streakDays: number;
  access: {
    activeDays30d: number;
    logins30d: number;
    failedLogins30d: number;
    mcpActions30d: number;
    series30d: number[];
  };
  edits: {
    total30d: number;
    created30d: number;
    updated30d: number;
    mcpSharePct: number;
    series30d: number[];
  };
  progress: {
    total30d: number;
    tasksCompleted30d: number;
    runs30d: number;
    findings30d: number;
    series30d: number[];
  };
  heatmap: {
    startDate: string;
    endDate: string;
    days: TelemetryDay[];
  };
};

export type DashboardData = {
  today: string;
  weekEnd: string;
  timezone: string;
  taskCounts: { overdue: number | null; due_week: number | null; done: number | null; total: number };
  upcoming: Record<string, unknown>[];
  projectStats: { status: string; count: number }[];
  paperStats: { status: string; count: number }[];
  patentStats: { status: string; count: number }[];
  outputs: { papers: number; patents: number; completedProjects: number };
  riskyProjects: Record<string, unknown>[];
  activity: Record<string, unknown>[];
  promotion: null | { title: string; progress: number; requiredGaps: number; metrics: Record<string, unknown>[] };
  telemetry: DashboardTelemetry;
};

function addCalendarDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = d.getUTCDay();
  const back = dow === 0 ? 6 : dow - 1;
  return addCalendarDays(date, -back);
}

function toCalendarDay(value: unknown, timezone: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return calendarDateInTimeZone(parsed, timezone);
}

export function buildDashboardTelemetry(today: string, timezone: string): DashboardTelemetry {
  const weeks = 24;
  const windowDays = 30;
  const thisWeekMonday = mondayOf(today);
  const heatmapStart = addCalendarDays(thisWeekMonday, -(weeks - 1) * 7);
  const window30Start = addCalendarDays(today, -(windowDays - 1));
  const querySince = addCalendarDays(heatmapStart, -1);

  const dayMap = new Map<string, TelemetryDay>();
  const orderedDays: TelemetryDay[] = [];
  for (let cur = heatmapStart; cur <= today; cur = addCalendarDays(cur, 1)) {
    const entry: TelemetryDay = {
      date: cur,
      weekStart: mondayOf(cur),
      total: 0,
      edits: 0,
      outputs: 0,
      access: 0,
      logins: 0,
      mcpWrites: 0,
      tasksCompleted: 0,
      runsCount: 0,
      findingsCount: 0,
    };
    dayMap.set(cur, entry);
    orderedDays.push(entry);
  }

  let failedLogins30d = 0;
  let created30d = 0;
  let updated30d = 0;
  let mcpEdits30d = 0;

  const logs = sqlite.prepare("SELECT action, summary, created_at FROM activity_logs WHERE created_at >= ?").all(querySince) as {
    action: string;
    summary: string;
    created_at: string;
  }[];

  for (const row of logs) {
    const date = toCalendarDay(row.created_at, timezone);
    if (!date) continue;
    const day = dayMap.get(date);
    if (!day) continue;

    if (row.action === "login") {
      day.logins += 1;
      day.access += 1;
      continue;
    }
    if (row.action === "login_failed") {
      if (date >= window30Start) failedLogins30d += 1;
      continue;
    }

    day.total += 1;
    const isMcp = typeof row.summary === "string" && row.summary.startsWith("MCP ");
    if (isMcp) {
      day.mcpWrites += 1;
      day.access += 1;
    }

    if (row.action === "create" || row.action === "import" || row.action === "upload") {
      day.edits += 1;
      if (date >= window30Start) {
        created30d += 1;
        if (isMcp) mcpEdits30d += 1;
      }
    } else if (row.action === "update") {
      day.edits += 1;
      if (date >= window30Start) {
        updated30d += 1;
        if (isMcp) mcpEdits30d += 1;
      }
    }
  }

  const completedTasks = sqlite
    .prepare("SELECT completed_at FROM tasks WHERE archived_at IS NULL AND status = 'done' AND completed_at IS NOT NULL AND completed_at >= ?")
    .all(querySince) as { completed_at: string }[];
  for (const row of completedTasks) {
    const date = toCalendarDay(row.completed_at, timezone);
    const day = date ? dayMap.get(date) : undefined;
    if (day) {
      day.tasksCompleted += 1;
      day.outputs += 1;
    }
  }

  const runs = sqlite
    .prepare("SELECT COALESCE(run_at, created_at) AS ts FROM experiment_runs WHERE archived_at IS NULL AND COALESCE(run_at, created_at) >= ?")
    .all(querySince) as { ts: string }[];
  for (const row of runs) {
    const date = toCalendarDay(row.ts, timezone);
    const day = date ? dayMap.get(date) : undefined;
    if (day) {
      day.runsCount += 1;
      day.outputs += 1;
    }
  }

  const recentFindings = sqlite
    .prepare("SELECT created_at FROM findings WHERE archived_at IS NULL AND created_at >= ?")
    .all(querySince) as { created_at: string }[];
  for (const row of recentFindings) {
    const date = toCalendarDay(row.created_at, timezone);
    const day = date ? dayMap.get(date) : undefined;
    if (day) {
      day.findingsCount += 1;
      day.outputs += 1;
    }
  }

  for (const day of orderedDays) {
    day.total = Math.max(day.total, day.outputs);
  }

  const windowSlice: TelemetryDay[] = [];
  for (let cur = window30Start; cur <= today; cur = addCalendarDays(cur, 1)) {
    const found = dayMap.get(cur);
    if (found) windowSlice.push(found);
  }

  let activeDays30d = 0;
  let logins30d = 0;
  let mcpActions30d = 0;
  let editsTotal30d = 0;
  let tasksCompleted30d = 0;
  let runs30d = 0;
  let findings30d = 0;

  for (const day of windowSlice) {
    if (day.total > 0 || day.logins > 0 || day.outputs > 0) activeDays30d += 1;
    logins30d += day.logins;
    mcpActions30d += day.mcpWrites;
    editsTotal30d += day.edits;
    tasksCompleted30d += day.tasksCompleted;
    runs30d += day.runsCount;
    findings30d += day.findingsCount;
  }

  const mcpSharePct = editsTotal30d > 0 ? Math.round((mcpEdits30d / editsTotal30d) * 100) : 0;
  const progressTotal30d = tasksCompleted30d + runs30d + findings30d;

  let streakDays = 0;
  const todayEntry = dayMap.get(today);
  let cursor = todayEntry && (todayEntry.total > 0 || todayEntry.outputs > 0) ? today : addCalendarDays(today, -1);
  while (true) {
    const entry = dayMap.get(cursor);
    if (!entry || (entry.total === 0 && entry.outputs === 0)) break;
    streakDays += 1;
    cursor = addCalendarDays(cursor, -1);
  }

  return {
    windowDays,
    weeks,
    streakDays,
    access: {
      activeDays30d,
      logins30d,
      failedLogins30d,
      mcpActions30d,
      series30d: windowSlice.map((d) => d.total + d.logins),
    },
    edits: {
      total30d: editsTotal30d,
      created30d,
      updated30d,
      mcpSharePct,
      series30d: windowSlice.map((d) => d.edits),
    },
    progress: {
      total30d: progressTotal30d,
      tasksCompleted30d,
      runs30d,
      findings30d,
      series30d: windowSlice.map((d) => d.outputs),
    },
    heatmap: {
      startDate: heatmapStart,
      endDate: today,
      days: orderedDays,
    },
  };
}

export function getDashboardData(timezone = getAppTimeZone()): DashboardData {
  const now = new Date();
  const today = calendarDateInTimeZone(now, timezone);
  const weekEnd = calendarDateInTimeZone(new Date(now.getTime() + 7 * 86400_000), timezone);
  const year = Number(today.slice(0, 4));

  const taskCounts = sqlite.prepare(`SELECT
    SUM(CASE WHEN status != 'done' AND due_at < ? THEN 1 ELSE 0 END) overdue,
    SUM(CASE WHEN status != 'done' AND due_at >= ? AND due_at <= ? THEN 1 ELSE 0 END) due_week,
    SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) done,
    COUNT(*) total FROM tasks WHERE archived_at IS NULL`).get(today, today, weekEnd) as DashboardData["taskCounts"];

  const rawUpcoming = sqlite.prepare("SELECT * FROM tasks WHERE archived_at IS NULL AND status != 'done' AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at, CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END LIMIT 8").all(weekEnd) as Record<string, unknown>[];
  const upcoming = rawUpcoming.map((row) => {
    const entityType = row.entity_type ? String(row.entity_type) : null;
    const entityId = row.entity_id ? String(row.entity_id) : null;
    const resolved = entityType && entityId ? resolveEntityTitle(entityType, entityId) : null;
    return { ...row, entityTitle: resolved?.title ?? null };
  });
  const projectStats = sqlite.prepare("SELECT status, COUNT(*) count FROM projects WHERE archived_at IS NULL GROUP BY status").all() as DashboardData["projectStats"];
  const paperStats = sqlite.prepare("SELECT status, COUNT(*) count FROM papers WHERE archived_at IS NULL GROUP BY status").all() as DashboardData["paperStats"];
  const patentStats = sqlite.prepare("SELECT status, COUNT(*) count FROM patents WHERE archived_at IS NULL GROUP BY status").all() as DashboardData["patentStats"];
  const outputs = {
    papers: (sqlite.prepare("SELECT COUNT(*) count FROM papers WHERE archived_at IS NULL AND status = 'published' AND ((published_at IS NOT NULL AND substr(published_at,1,4) = ?) OR (published_at IS NULL AND year = ?))").get(String(year), year) as { count: number }).count,
    patents: (sqlite.prepare("SELECT COUNT(*) count FROM patents WHERE archived_at IS NULL AND status = 'granted' AND granted_at IS NOT NULL AND substr(granted_at,1,4) = ?").get(String(year)) as { count: number }).count,
    completedProjects: (sqlite.prepare("SELECT COUNT(*) count FROM projects WHERE archived_at IS NULL AND status = 'completed' AND completed_at IS NOT NULL AND substr(completed_at,1,4) = ?").get(String(year)) as { count: number }).count,
  };
  const riskyProjects = sqlite.prepare("SELECT id,title,risk,progress,end_date FROM projects WHERE archived_at IS NULL AND status IN ('planning','active','paused') AND (risk != 'normal' OR (end_date IS NOT NULL AND end_date <= ?)) ORDER BY CASE risk WHEN 'high' THEN 0 WHEN 'watch' THEN 1 ELSE 2 END, end_date LIMIT 5").all(weekEnd) as Record<string, unknown>[];
  const activity = sqlite.prepare("SELECT * FROM activity_logs WHERE action NOT IN ('login', 'login_failed') ORDER BY created_at DESC LIMIT 8").all() as Record<string, unknown>[];
  const promotion = (getPromotionOverview()[0] ?? null) as unknown as DashboardData["promotion"];
  const telemetry = buildDashboardTelemetry(today, timezone);

  return { today, weekEnd, timezone, taskCounts, upcoming, projectStats, paperStats, patentStats, outputs, riskyProjects, activity, promotion, telemetry };
}
