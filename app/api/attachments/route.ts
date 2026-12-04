import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextRequest } from "next/server";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { requireApiSession } from "@/lib/security";
import { entityExists } from "@/lib/services/links";
import { isValidEntityType } from "@/lib/services/records";
import { ServiceError, jsonError, nowIso, safeFilename } from "@/lib/utils";

const allowedExtensions = new Set([".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".png", ".jpg", ".jpeg", ".webp", ".zip"]);

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;

  const form = await request.formData();
  const file = form.get("file");
  const entityType = String(form.get("entityType") ?? "");
  const entityId = String(form.get("entityId") ?? "");
  const label = String(form.get("label") ?? "").slice(0, 100);
  if (!(file instanceof File) || !isValidEntityType(entityType) || !/^[0-9a-f-]{36}$/i.test(entityId)) {
    return jsonError("附件信息不完整", 400, "VALIDATION_ERROR");
  }
  if (!entityExists(entityType, entityId)) {
    return jsonError("关联的记录不存在", 404, "NOT_FOUND");
  }

  const maxMb = Math.max(1, Number(process.env.MAX_UPLOAD_MB ?? 100));
  const maxBytes = (Number.isFinite(maxMb) ? maxMb : 100) * 1024 * 1024;
  const ext = path.extname(file.name).toLowerCase();
  if (!allowedExtensions.has(ext)) return jsonError("不支持该文件类型", 415, "UNSUPPORTED_FILE");
  if (file.size === 0) return jsonError("不能上传空文件", 400, "VALIDATION_ERROR");
  if (file.size > maxBytes) return jsonError(`文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE");

  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  fs.mkdirSync(uploadDir, { recursive: true });
  const id = crypto.randomUUID();
  const storageName = `${id}${ext}`;
  const target = path.join(uploadDir, storageName);
  const originalName = safeFilename(file.name);

  const hash = createHash("sha256");
  let bytesWritten = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesWritten += chunk.length;
      if (bytesWritten > maxBytes) {
        callback(new ServiceError(`文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE"));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(file.stream() as never), meter, fs.createWriteStream(target, { flags: "wx" }));
    if (bytesWritten === 0) throw new ServiceError("不能上传空文件", 400, "VALIDATION_ERROR");
    const sha256 = hash.digest("hex");
    sqlite.prepare("INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,label,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(id, entityType, entityId, originalName, storageName, file.type || "application/octet-stream", bytesWritten, sha256, label || null, nowIso());
  } catch (error) {
    fs.rmSync(target, { force: true });
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code);
    throw error;
  }

  logActivity("upload", `上传附件：${originalName}`, entityType, entityId);
  return Response.json({ item: { id, originalName, size: bytesWritten, label } }, { status: 201 });
}
