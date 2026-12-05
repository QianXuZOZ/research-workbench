import { sqlite } from "@/lib/db";
import {
  getInProgressStatusesForMetric,
  parseSourceFilter,
  resolvePromotionStatusFilter,
} from "@/lib/promotion-filter";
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

function dateExpressionFor(sourceType: string, statuses: string[] | null): string {
  const isExact = (target: string) => statuses?.length === 1 && statuses[0] === target;
  const isSubsetOf = (allowed: string[]) => Boolean(statuses?.length) && statuses!.every((s) => allowed.includes(s));

  if (sourceType === "projects") {
    return isExact("completed")
      ? "completed_at"
      : "COALESCE(completed_at, start_date, substr(created_at, 1, 10))";
  }
  if (sourceType === "papers") {
    if (isExact("published")) {
      return "COALESCE(published_at, CASE WHEN year IS NOT NULL THEN printf('%04d-01-01', year) END)";
    }
    if (isExact("accepted")) return "COALESCE(accepted_at, published_at)";
    if (isSubsetOf(["accepted", "published"])) {
      return "CASE WHEN status = 'published' THEN COALESCE(published_at, CASE WHEN year IS NOT NULL THEN printf('%04d-01-01', year) END) ELSE COALESCE(accepted_at, published_at, CASE WHEN year IS NOT NULL THEN printf('%04d-01-01', year) END) END";
    }
    if (isSubsetOf(["submitted", "revision"])) {
      return "COALESCE(submitted_at, substr(created_at, 1, 10))";
    }
    return "COALESCE(published_at, accepted_at, submitted_at, substr(created_at, 1, 10))";
  }
  if (sourceType === "patents") {
    if (isExact("granted")) return "granted_at";
    if (isExact("published")) return "COALESCE(published_at, filed_at)";
    if (isSubsetOf(["filed", "examining"])) {
      return "COALESCE(filed_at, substr(created_at, 1, 10))";
    }
    return "COALESCE(granted_at, published_at, filed_at, substr(created_at, 1, 10))";
  }
  if (sourceType === "growth") {
    return isExact("completed")
      ? "completed_at"
      : "COALESCE(completed_at, started_at, substr(created_at, 1, 10))";
  }
  return "substr(created_at, 1, 10)";
}

export function computeMetric(metric: MetricRow, cycle?: MetricRow) {
  const sourceType = String(metric.source_type);
  const filter = parseSourceFilter(metric.source_filter);
  const resolved = resolvePromotionStatusFilter(sourceType, filter);
  let current = Number(metric.manual_value ?? 0);
  let inProgressCount = 0;
  let evidence: { id: string; type: string; title: string; status: string; date: string | null }[] = [];

  if (sourceTables[sourceType]) {
    const where = ["archived_at IS NULL"];
    const values: unknown[] = [];
    if (resolved.mode === "filtered" && resolved.statuses.length > 0) {
      where.push(`status IN (${resolved.statuses.map(() => "?").join(", ")})`);
      values.push(...resolved.statuses);
    }
    if (filter.category && ["projects", "growth"].includes(sourceType)) {
      where.push("category = ?");
      values.push(filter.category);
    }

    const dateExpr = dateExpressionFor(sourceType, resolved.mode === "filtered" ? resolved.statuses : null);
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
    const rows = sqlite.prepare(`SELECT id, title, status, (${dateExpr}) AS date FROM ${sourceTables[sourceType]} WHERE ${where.join(" AND ")} ORDER BY (${dateExpr}) DESC, updated_at DESC LIMIT 100`)
      .all(...values) as { id: string; title: string; status: string; date: string | null }[];
    evidence = rows.map((row) => ({ ...row, type: sourceType }));

    if (!cycle || cycle.status === "active" || cycle.status === "planning") {
      const inProgressStatuses = getInProgressStatusesForMetric(sourceType, resolved);
      if (inProgressStatuses.length > 0) {
        const ipWhere = ["archived_at IS NULL", `status IN (${inProgressStatuses.map(() => "?").join(", ")})`];
        const ipValues: unknown[] = [...inProgressStatuses];
        if (filter.category && ["projects", "growth"].includes(sourceType)) {
          ipWhere.push("category = ?");
          ipValues.push(filter.category);
        }
        inProgressCount = Number(
          (sqlite.prepare(`SELECT COUNT(*) AS value FROM ${sourceTables[sourceType]} WHERE ${ipWhere.join(" AND ")}`).get(...ipValues) as { value: number }).value,
        );
      }
    }
  }

  const rawManual = metric.id
    ? (sqlite.prepare("SELECT id, entity_type AS entityType, entity_id AS entityId, note, created_at AS createdAt FROM promotion_evidence_links WHERE metric_id = ? ORDER BY created_at DESC")
      .all(metric.id) as { id: string; entityType: string; entityId: string; note: string | null; createdAt: string }[])
    : [];
  const manualEvidence = rawManual.map((item) => {
    const resolvedEntity = resolveEntityTitle(item.entityType, item.entityId);
    return {
      ...item,
      title: resolvedEntity?.title ?? "记录已删除",
      path: resolvedEntity?.path ?? null,
    };
  });

  const target = Math.max(0, Number(metric.target_value ?? 0));
  const ratio = target === 0 ? 1 : clamp(current / target, 0, 1);
  const score = ratio * Number(metric.weight ?? 1);
  return {
    current,
    target,
    ratio,
    score,
    met: current >= target,
    filterLabel: resolved.label,
    effectiveStatuses: resolved.mode === "filtered" ? resolved.statuses : null,
    inProgressCount,
    evidence,
    manualEvidence,
  };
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
