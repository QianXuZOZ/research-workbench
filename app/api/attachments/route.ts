import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextRequest } from "next/server";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { requireApiSession } from "@/lib/security";
import {
  ALLOWED_ATTACHMENT_EXTENSIONS,
  MIME_BY_EXTENSION,
  getMaxUploadBytes,
  getUploadDir,
  toAttachmentMetadata,
} from "@/lib/services/attachments";
import { entityExists } from "@/lib/services/links";
import { isValidEntityType } from "@/lib/services/records";
import { ServiceError, jsonError, nowIso, safeFilename } from "@/lib/utils";

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;

  const form = await request.formData();
  const file = form.get("file");
  const entityType = String(form.get("entityType") ?? "");
  const entityId = String(form.get("entityId") ?? "");
  const label = String(form.get("label") ?? "").trim().slice(0, 100);
  if (!(file instanceof File) || !isValidEntityType(entityType) || !/^[0-9a-f-]{36}$/i.test(entityId)) {
    return jsonError("附件信息不完整", 400, "VALIDATION_ERROR");
  }
  if (!entityExists(entityType, entityId)) {
    return jsonError("关联的记录不存在", 404, "NOT_FOUND");
  }

  const maxBytes = getMaxUploadBytes();
  const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) return jsonError("不支持该文件类型", 415, "UNSUPPORTED_FILE");
  if (file.size === 0) return jsonError("不能上传空文件", 400, "VALIDATION_ERROR");
  if (file.size > maxBytes) return jsonError(`文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE");

  const uploadDir = getUploadDir();
  fs.mkdirSync(uploadDir, { recursive: true });
  const id = crypto.randomUUID();
  const storageName = `${id}${ext}`;
  const target = path.join(uploadDir, storageName);
  const originalName = safeFilename(file.name);
  const mimeType = MIME_BY_EXTENSION[ext] ?? (file.type || "application/octet-stream");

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

  const now = nowIso();
  let sha256 = "";
  try {
    await pipeline(Readable.fromWeb(file.stream() as never), meter, fs.createWriteStream(target, { flags: "wx" }));
    if (bytesWritten === 0) throw new ServiceError("不能上传空文件", 400, "VALIDATION_ERROR");
    sha256 = hash.digest("hex");
    sqlite.transaction(() => {
      sqlite.prepare("INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,label,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .run(id, entityType, entityId, originalName, storageName, mimeType, bytesWritten, sha256, label || null, now);
      if (entityType === "topics") {
        sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, entityId);
      } else if (entityType === "steps") {
        const stepRow = sqlite.prepare("SELECT topic_id FROM research_steps WHERE id = ?").get(entityId) as { topic_id: string } | undefined;
        if (stepRow) sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, stepRow.topic_id);
      }
      logActivity("upload", `上传附件：${originalName}`, entityType, entityId);
    })();
  } catch (error) {
    fs.rmSync(target, { force: true });
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code);
    throw error;
  }

  return Response.json({
    item: toAttachmentMetadata({
      id,
      originalName,
      mimeType,
      size: bytesWritten,
      sha256,
      label: label || null,
      createdAt: now,
    }),
  }, { status: 201 });
}
