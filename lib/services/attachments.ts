import fs from "node:fs";
import path from "node:path";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { ServiceError, resolveSafePath } from "@/lib/utils";

/**
 * Delete a stored attachment record and its underlying file on disk after transaction commit.
 */
export function deleteAttachment(id: string, actor: "user" | "mcp" = "user") {
  const row = sqlite.prepare("SELECT id, storage_name, original_name, entity_type, entity_id FROM attachments WHERE id = ?")
    .get(id) as { id: string; storage_name: string; original_name: string; entity_type: string; entity_id: string } | undefined;
  if (!row) throw new ServiceError("附件不存在", 404, "NOT_FOUND");

  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  const filePath = resolveSafePath(uploadDir, row.storage_name);
  if (!filePath) throw new ServiceError("附件路径无效", 400, "INVALID_PATH");

  const prefix = actor === "mcp" ? "MCP " : "";
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM attachments WHERE id = ?").run(id);
    logActivity("delete", `${prefix}删除附件：${row.original_name}`, row.entity_type, row.entity_id);
  })();

  fs.rmSync(filePath, { force: true });
  return { ok: true, id: row.id, originalName: row.original_name, entityType: row.entity_type, entityId: row.entity_id };
}
