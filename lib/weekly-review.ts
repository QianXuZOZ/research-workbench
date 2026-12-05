import { z } from "zod";
import { sqlite } from "@/lib/db";
import { ServiceError, nowIso } from "@/lib/utils";
import { logActivity } from "@/lib/activity";

export const weeklyReviewInputSchema = z.object({
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reflection: z.string().max(10000).nullable().optional(),
  nextFocus: z.string().max(10000).nullable().optional(),
});
export type WeeklyReviewInput = z.infer<typeof weeklyReviewInputSchema>;

export function saveWeeklyReview(raw: WeeklyReviewInput, actor: "web" | "mcp" = "web") {
  const data = weeklyReviewInputSchema.parse(raw);
  const now = nowIso();
  const existing = sqlite.prepare("SELECT * FROM weekly_reviews WHERE period_start=?").get(data.periodStart) as Record<string,unknown> | undefined;

  if (existing) {
    const reflection = data.reflection === undefined ? (existing.reflection ?? null) : (data.reflection || null);
    const nextFocus = data.nextFocus === undefined ? (existing.next_focus ?? null) : (data.nextFocus || null);
    sqlite.prepare("UPDATE weekly_reviews SET period_end=?,reflection=?,next_focus=?,updated_at=? WHERE id=?")
      .run(data.periodEnd, reflection, nextFocus, now, String(existing.id));
    logActivity("update", `${actor === "mcp" ? "MCP " : ""}更新周复盘：${data.periodStart}`, "reviews", String(existing.id));
    return sqlite.prepare("SELECT * FROM weekly_reviews WHERE id=?").get(String(existing.id)) as Record<string,unknown>;
  }

  const id = crypto.randomUUID();
  sqlite.prepare("INSERT INTO weekly_reviews (id,period_start,period_end,reflection,next_focus,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
    .run(id, data.periodStart, data.periodEnd, data.reflection || null, data.nextFocus || null, now, now);
  logActivity("create", `${actor === "mcp" ? "MCP " : ""}创建周复盘：${data.periodStart}`, "reviews", id);
  return sqlite.prepare("SELECT * FROM weekly_reviews WHERE id=?").get(id) as Record<string,unknown>;
}

export function deleteWeeklyReview(input: { id?: string; periodStart?: string }, actor: "web" | "mcp" = "web") {
  const id = input.id?.trim();
  const periodStart = input.periodStart?.trim();
  if (!id && !periodStart) {
    throw new ServiceError("请提供周复盘 id 或 periodStart", 400, "VALIDATION_ERROR");
  }
  const row = (id && periodStart
    ? sqlite.prepare("SELECT id, period_start, period_end FROM weekly_reviews WHERE id = ? AND period_start = ?").get(id, periodStart)
    : id
      ? sqlite.prepare("SELECT id, period_start, period_end FROM weekly_reviews WHERE id = ?").get(id)
      : sqlite.prepare("SELECT id, period_start, period_end FROM weekly_reviews WHERE period_start = ?").get(periodStart)) as
    | { id: string; period_start: string; period_end: string }
    | undefined;
  if (!row) throw new ServiceError("周复盘不存在", 404, "NOT_FOUND");

  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM weekly_reviews WHERE id = ?").run(row.id);
    logActivity("delete", `${prefix}删除周复盘：${row.period_start}`, "reviews", row.id);
  })();
  return { ok: true, id: row.id, periodStart: row.period_start, periodEnd: row.period_end };
}
