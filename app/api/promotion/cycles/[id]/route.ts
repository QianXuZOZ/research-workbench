import { NextRequest } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { requireApiSession } from "@/lib/security";
import { jsonError, nowIso } from "@/lib/utils";

const patchSchema = z.object({
  title: z.string().trim().min(1, "请输入周期名称").max(200).optional(),
  targetRole: z.string().trim().max(200).nullable().optional(),
  status: z.enum(["planning", "active", "submitted", "completed"]).optional(),
  startsAt: z.string().trim().max(40).nullable().optional(),
  dueAt: z.string().trim().max(40).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
}).strict();

const columnMap: Record<string, string> = {
  title: "title",
  targetRole: "target_role",
  status: "status",
  startsAt: "starts_at",
  dueAt: "due_at",
  notes: "notes",
};

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const current = sqlite.prepare("SELECT title FROM promotion_cycles WHERE id = ? AND archived_at IS NULL").get(id) as { title: string } | undefined;
  if (!current) return jsonError("评审周期不存在", 404, "NOT_FOUND");
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "请求内容无效", 400, "VALIDATION_ERROR");
  }
  const entries = Object.entries(parsed.data).filter(([, value]) => value !== undefined);
  if (!entries.length) return jsonError("没有可更新的内容", 400, "VALIDATION_ERROR");
  sqlite.prepare(`UPDATE promotion_cycles SET ${entries.map(([key]) => `${columnMap[key]} = ?`).join(",")}, updated_at = ? WHERE id = ?`)
    .run(...entries.map(([, value]) => (value === "" ? null : value)), nowIso(), id);
  logActivity("update", `更新晋升周期：${parsed.data.title ?? current.title}`, "promotion", id);
  return Response.json({ ok: true });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const current = sqlite.prepare("SELECT title FROM promotion_cycles WHERE id = ? AND archived_at IS NULL").get(id) as { title: string } | undefined;
  if (!current) return jsonError("评审周期不存在", 404, "NOT_FOUND");
  const now = nowIso();
  sqlite.prepare("UPDATE promotion_cycles SET archived_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
  logActivity("archive", `归档晋升周期：${current.title}`, "promotion", id);
  return Response.json({ ok: true });
}
