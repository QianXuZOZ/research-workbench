import { z } from "zod";
import { sqlite } from "@/lib/db";
import { ServiceError, nowIso } from "@/lib/utils";
import { createQuickCapture } from "@/lib/quick-capture";
import { logActivity } from "@/lib/activity";

export const inboxTargetSchema = z.enum(["task","question","finding","literature"]);
export type InboxTarget = z.infer<typeof inboxTargetSchema>;

export function processInboxItem(id: string, targetType: InboxTarget, actor: "web" | "mcp" = "web") {
  const item = sqlite.prepare("SELECT * FROM inbox_items WHERE id=? AND archived_at IS NULL").get(id) as Record<string,unknown> | undefined;
  if (!item) throw new Error("INBOX_NOT_FOUND");
  if (item.status === "processed") throw new Error("ALREADY_PROCESSED");

  const created = createQuickCapture({
    type: targetType,
    title: String(item.title),
    notes: item.body ? String(item.body) : null,
    url: item.source_url ? String(item.source_url) : null,
  }, actor);
  const now = nowIso();
  sqlite.prepare("UPDATE inbox_items SET status='processed',target_type=?,target_id=?,processed_at=?,updated_at=? WHERE id=?")
    .run(targetType, created.id, now, now, id);
  logActivity("update", `${actor === "mcp" ? "MCP " : ""}整理 Inbox：${String(item.title)} → ${targetType}`, "inbox", id);
  return { ok: true, inboxId: id, targetType: created.type, targetId: created.id };
}

export function deleteInboxItem(id: string, actor: "web" | "mcp" = "web") {
  const row = sqlite.prepare("SELECT id, title FROM inbox_items WHERE id = ?").get(id) as { id: string; title: string } | undefined;
  if (!row) throw new ServiceError("收集箱记录不存在", 404, "NOT_FOUND");
  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM inbox_items WHERE id = ?").run(id);
    logActivity("delete", `${prefix}删除收集箱条目：${row.title}`, "inbox", id);
  })();
  return { ok: true, id: row.id, title: row.title };
}
