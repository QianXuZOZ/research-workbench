import { NextRequest } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import {
  buildPromotionSourceFilter,
  DEFAULT_PROMOTION_STATUS,
  resolvePromotionStatusFilter,
} from "@/lib/promotion-filter";
import { requireApiSession } from "@/lib/security";
import { jsonError, nowIso } from "@/lib/utils";

const patchSchema = z.object({
  category: z.string().trim().min(1, "请输入指标类别").max(100).optional(),
  name: z.string().trim().min(1, "请输入指标名称").max(200).optional(),
  metricType: z.enum(["count", "number", "boolean", "score"]).optional(),
  sourceType: z.enum(["manual", "projects", "papers", "patents", "growth"]).optional(),
  sourceFilter: z.record(z.string(), z.unknown()).nullable().optional(),
  targetValue: z.coerce.number().min(0).optional(),
  manualValue: z.coerce.number().min(0).optional(),
  weight: z.coerce.number().min(0).optional(),
  required: z.boolean().optional(),
  evidenceNotes: z.string().max(5000).nullable().optional(),
}).strict();

const columnMap: Record<string, string> = {
  category: "category",
  name: "name",
  metricType: "metric_type",
  sourceType: "source_type",
  sourceFilter: "source_filter",
  targetValue: "target_value",
  manualValue: "manual_value",
  weight: "weight",
  required: "required",
  evidenceNotes: "evidence_notes",
};

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const current = sqlite.prepare("SELECT name, source_type, source_filter FROM promotion_metrics WHERE id = ? AND archived_at IS NULL").get(id) as
    | { name: string; source_type: string; source_filter: string | null }
    | undefined;
  if (!current) return jsonError("晋升指标不存在", 404, "NOT_FOUND");
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "指标内容无效", 400, "VALIDATION_ERROR");
  }
  const updates: Record<string, unknown> = Object.fromEntries(
    Object.entries(parsed.data).filter(([, value]) => value !== undefined),
  );
  if (!Object.keys(updates).length) return jsonError("没有可更新的内容", 400, "VALIDATION_ERROR");

  const nextSourceType = parsed.data.sourceType ?? current.source_type;
  if (parsed.data.sourceType !== undefined || parsed.data.sourceFilter !== undefined) {
    if (nextSourceType === "manual") {
      updates.sourceFilter = null;
    } else if (parsed.data.sourceFilter !== undefined) {
      const resolved = resolvePromotionStatusFilter(nextSourceType, parsed.data.sourceFilter);
      updates.sourceFilter = buildPromotionSourceFilter(nextSourceType, resolved.formValue, parsed.data.sourceFilter);
    } else if (parsed.data.sourceType !== current.source_type) {
      updates.sourceFilter = { status: DEFAULT_PROMOTION_STATUS[nextSourceType] };
    }
  }

  const entries = Object.entries(updates);
  const values = entries.map(([key, value]) => {
    if (key === "sourceFilter") return value ? JSON.stringify(value) : null;
    if (key === "required") return value ? 1 : 0;
    return value === "" ? null : value;
  });
  sqlite.prepare(`UPDATE promotion_metrics SET ${entries.map(([key]) => `${columnMap[key]} = ?`).join(",")}, updated_at = ? WHERE id = ?`)
    .run(...values, nowIso(), id);
  logActivity("update", `更新晋升指标：${parsed.data.name ?? current.name}`, "promotion", id);
  return Response.json({ ok: true });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const current = sqlite.prepare("SELECT name FROM promotion_metrics WHERE id = ? AND archived_at IS NULL").get(id) as { name: string } | undefined;
  if (!current) return jsonError("晋升指标不存在", 404, "NOT_FOUND");
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM promotion_evidence_links WHERE metric_id = ?").run(id);
    sqlite.prepare("DELETE FROM promotion_metrics WHERE id = ?").run(id);
    logActivity("delete", `删除晋升指标：${current.name}`, "promotion", id);
  })();
  return Response.json({ ok: true });
}
