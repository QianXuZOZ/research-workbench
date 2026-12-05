import { sqlite } from "@/lib/db";
import { resolveEntityTitle } from "@/lib/services/links";
import { clamp } from "@/lib/utils";

type MetricRow = Record<string, unknown>;

const sourceTables: Record<string, string> = { projects: "projects", papers: "papers", patents: "patents", growth: "growth_items" };
const allowedFields: Record<string, string[]> = {
  projects: ["funding", "progress"],
  papers: ["impact_factor"],
  patents: [],
  growth: ["current_value", "target_value"],
};

function dateExpressionFor(sourceType: string, statusFilter?: string): string {
  if (sourceType === "projects") {
    return statusFilter === "completed"
      ? "completed_at"
      : "COALESCE(completed_at, start_date, substr(created_at, 1, 10))";
  }
  if (sourceType === "papers") {
    if (statusFilter === "published") {
      return "COALESCE(published_at, CASE WHEN year IS NOT NULL THEN printf('%04d-01-01', year) END)";
    }
    if (statusFilter === "accepted") return "COALESCE(accepted_at, published_at)";
    if (statusFilter === "submitted" || statusFilter === "revision") {
      return "COALESCE(submitted_at, substr(created_at, 1, 10))";
    }
    return "COALESCE(published_at, accepted_at, submitted_at, substr(created_at, 1, 10))";
  }
  if (sourceType === "patents") {
    if (statusFilter === "granted") return "granted_at";
    if (statusFilter === "published") return "COALESCE(published_at, filed_at)";
    if (statusFilter === "filed" || statusFilter === "examining") {
      return "COALESCE(filed_at, substr(created_at, 1, 10))";
    }
    return "COALESCE(granted_at, published_at, filed_at, substr(created_at, 1, 10))";
  }
  if (sourceType === "growth") {
    return statusFilter === "completed"
      ? "completed_at"
      : "COALESCE(completed_at, started_at, substr(created_at, 1, 10))";
  }
  return "substr(created_at, 1, 10)";
}

export function computeMetric(metric: MetricRow, cycle?: MetricRow) {
  const sourceType = String(metric.source_type);
  let current = Number(metric.manual_value ?? 0);
  let evidence: { id: string; type: string; title: string; date: string | null }[] = [];

  if (sourceTables[sourceType]) {
    let filter: { status?: string; field?: string; category?: string } = {};
    try { filter = metric.source_filter ? JSON.parse(String(metric.source_filter)) : {}; } catch { filter = {}; }
    const where = ["archived_at IS NULL"];
    const values: unknown[] = [];
    if (filter.status) { where.push("status = ?"); values.push(filter.status); }
    if (filter.category && ["projects", "growth"].includes(sourceType)) { where.push("category = ?"); values.push(filter.category); }

    const dateExpr = dateExpressionFor(sourceType, filter.status);
    const startsAt = cycle?.starts_at ? String(cycle.starts_at) : null;
    const dueAt = cycle?.due_at ? String(cycle.due_at) : null;
    if (startsAt) { where.push(`(${dateExpr}) IS NOT NULL AND (${dateExpr}) >= ?`); values.push(startsAt); }
    if (dueAt) { where.push(`(${dateExpr}) IS NOT NULL AND (${dateExpr}) <= ?`); values.push(dueAt); }

    const field = filter.field && allowedFields[sourceType]?.includes(filter.field) ? filter.field : null;
    if (String(metric.metric_type) === "number" && field) {
      current = Number((sqlite.prepare(`SELECT COALESCE(SUM(${field}), 0) AS value FROM ${sourceTables[sourceType]} WHERE ${where.join(" AND ")}`).get(...values) as { value: number }).value);
    } else {
      current = Number((sqlite.prepare(`SELECT COUNT(*) AS value FROM ${sourceTables[sourceType]} WHERE ${where.join(" AND ")}`).get(...values) as { value: number }).value);
    }
    const rows = sqlite.prepare(`SELECT id, title, (${dateExpr}) AS date FROM ${sourceTables[sourceType]} WHERE ${where.join(" AND ")} ORDER BY (${dateExpr}) DESC, updated_at DESC LIMIT 100`)
      .all(...values) as { id: string; title: string; date: string | null }[];
    evidence = rows.map((row) => ({ ...row, type: sourceType }));
  }

  const rawManual = metric.id
    ? (sqlite.prepare("SELECT id, entity_type AS entityType, entity_id AS entityId, note, created_at AS createdAt FROM promotion_evidence_links WHERE metric_id = ? ORDER BY created_at DESC")
      .all(metric.id) as { id: string; entityType: string; entityId: string; note: string | null; createdAt: string }[])
    : [];
  const manualEvidence = rawManual.map((item) => {
    const resolved = resolveEntityTitle(item.entityType, item.entityId);
    return {
      ...item,
      title: resolved?.title ?? "记录已删除",
      path: resolved?.path ?? null,
    };
  });

  const target = Math.max(0, Number(metric.target_value ?? 0));
  const ratio = target === 0 ? 1 : clamp(current / target, 0, 1);
  const score = ratio * Number(metric.weight ?? 1);
  return { current, target, ratio, score, met: current >= target, evidence, manualEvidence };
}

export function getPromotionOverview() {
  const cycles = sqlite.prepare("SELECT * FROM promotion_cycles WHERE archived_at IS NULL ORDER BY status = 'active' DESC, due_at IS NULL, due_at").all() as MetricRow[];
  return cycles.map((cycle) => {
    const metrics = sqlite.prepare("SELECT * FROM promotion_metrics WHERE cycle_id = ? AND archived_at IS NULL ORDER BY required DESC, category, created_at").all(cycle.id) as MetricRow[];
    const computed: Array<MetricRow & ReturnType<typeof computeMetric>> = metrics.map((metric) => ({ ...metric, ...computeMetric(metric, cycle) }));
    const totalWeight = computed.reduce((sum, metric) => sum + Number(metric.weight), 0);
    const earned = computed.reduce((sum, metric) => sum + metric.score, 0);
    const result: MetricRow & {
      metrics: typeof computed;
      progress: number;
      requiredGaps: number;
    } = {
      ...cycle,
      metrics: computed,
      progress: totalWeight ? Math.round((earned / totalWeight) * 100) : 0,
      requiredGaps: computed.filter((metric) => Boolean(metric.required) && !metric.met).length,
    };
    return result;
  });
}
