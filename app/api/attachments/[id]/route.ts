import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextRequest } from "next/server";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { requireApiSession } from "@/lib/security";
import { jsonError, resolveSafePath } from "@/lib/utils";

const INLINE_SAFE_MIMES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const row = sqlite.prepare("SELECT * FROM attachments WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return jsonError("附件不存在", 404, "NOT_FOUND");
  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  const filePath = resolveSafePath(uploadDir, String(row.storage_name ?? ""));
  if (!filePath) return jsonError("附件路径无效", 400, "INVALID_PATH");
  if (!fs.existsSync(filePath)) return jsonError("附件文件已丢失", 404, "FILE_MISSING");
  const stat = fs.statSync(filePath);
  const mimeType = String(row.mime_type);
  const inline = request.nextUrl.searchParams.get("inline") === "1" && INLINE_SAFE_MIMES.has(mimeType);
  const stream = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream;
  return new Response(stream, {
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(stat.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(String(row.original_name))}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const row = sqlite.prepare("SELECT storage_name, original_name, entity_type, entity_id FROM attachments WHERE id = ?")
    .get(id) as { storage_name: string; original_name: string; entity_type: string; entity_id: string } | undefined;
  if (!row) return jsonError("附件不存在", 404, "NOT_FOUND");
  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  const filePath = resolveSafePath(uploadDir, row.storage_name);
  if (!filePath) return jsonError("附件路径无效", 400, "INVALID_PATH");
  sqlite.prepare("DELETE FROM attachments WHERE id = ?").run(id);
  fs.rmSync(filePath, { force: true });
  logActivity("delete", `删除附件：${row.original_name}`, row.entity_type, row.entity_id);
  return Response.json({ ok: true });
}
