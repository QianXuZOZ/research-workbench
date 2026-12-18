import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logActivity } from "@/lib/activity";
import { sqlite } from "@/lib/db";
import { entityExists } from "@/lib/services/links";
import { isValidEntityType } from "@/lib/services/records";
import { ServiceError, nowIso, resolveSafePath, safeFilename } from "@/lib/utils";

export const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".png", ".jpg", ".jpeg", ".webp", ".gif",
  ".csv", ".txt", ".md", ".json", ".zip",
]);

export const INLINE_SAFE_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

export const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".zip": "application/zip",
};

export interface AttachmentMetadata {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  sha256: string;
  label: string | null;
  createdAt: string;
  downloadUrl: string;
  previewUrl: string | null;
}

export function getUploadDir() {
  return path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
}

export function getMaxUploadBytes() {
  const maxMb = Math.max(1, Number(process.env.MAX_UPLOAD_MB ?? 100));
  return (Number.isFinite(maxMb) ? maxMb : 100) * 1024 * 1024;
}

export function getMcpMaxUploadBytes() {
  const maxUploadMb = Math.max(1, Math.floor(getMaxUploadBytes() / (1024 * 1024)));
  const raw = Number(process.env.MCP_MAX_UPLOAD_MB ?? 15);
  const clampedMb = Math.min(maxUploadMb, Math.max(1, Number.isFinite(raw) ? raw : 15));
  return clampedMb * 1024 * 1024;
}

export function toAttachmentMetadata(row: {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  sha256: string;
  label: string | null;
  createdAt: string;
}): AttachmentMetadata {
  return {
    ...row,
    downloadUrl: `/api/attachments/${row.id}`,
    previewUrl: INLINE_SAFE_MIMES.has(row.mimeType) ? `/api/attachments/${row.id}?inline=1` : null,
  };
}

export function listAttachments(entityType: string, entityId: string): AttachmentMetadata[] {
  const rows = sqlite.prepare(
    "SELECT id, original_name AS originalName, mime_type AS mimeType, size, sha256, label, created_at AS createdAt FROM attachments WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC",
  ).all(entityType, entityId) as {
    id: string;
    originalName: string;
    mimeType: string;
    size: number;
    sha256: string;
    label: string | null;
    createdAt: string;
  }[];
  return rows.map(toAttachmentMetadata);
}

/**
 * Decode a raw base64 string or data URI into a Buffer while enforcing maxBytes before allocation.
 */
export function decodeBase64Payload(raw: string, maxBytes: number): { buffer: Buffer; dataUriMime: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ServiceError("附件内容不能为空", 400, "VALIDATION_ERROR");
  }

  let dataUriMime: string | null = null;
  let base64Body = trimmed;
  if (trimmed.startsWith("data:")) {
    const match = /^data:([a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+);base64,([\s\S]*)$/.exec(trimmed);
    if (!match) {
      throw new ServiceError("Data URI 格式无效，仅支持 base64 编码", 400, "VALIDATION_ERROR");
    }
    dataUriMime = match[1].toLowerCase();
    base64Body = match[2];
  }

  const cleaned = base64Body.replace(/\s+/g, "");
  if (!cleaned) {
    throw new ServiceError("附件内容不能为空", 400, "VALIDATION_ERROR");
  }

  const maxBase64Length = Math.ceil(maxBytes / 3) * 4 + 4;
  if (cleaned.length > maxBase64Length) {
    const maxMb = Math.max(1, Math.round((maxBytes / (1024 * 1024)) * 10) / 10);
    throw new ServiceError(`文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE");
  }

  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new ServiceError("Base64 编码格式无效", 400, "VALIDATION_ERROR");
  }

  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0) {
    throw new ServiceError("不能上传空文件", 400, "VALIDATION_ERROR");
  }
  if (buffer.length > maxBytes) {
    const maxMb = Math.max(1, Math.round((maxBytes / (1024 * 1024)) * 10) / 10);
    throw new ServiceError(`文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE");
  }

  return { buffer, dataUriMime };
}

function touchTopicTimestampIfApplicable(entityType: string, entityId: string, now: string) {
  if (entityType === "topics") {
    sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, entityId);
  } else if (entityType === "steps") {
    const row = sqlite.prepare("SELECT topic_id FROM research_steps WHERE id = ?").get(entityId) as { topic_id: string } | undefined;
    if (row) {
      sqlite.prepare("UPDATE research_topics SET updated_at = ? WHERE id = ?").run(now, row.topic_id);
    }
  }
}

export function saveAttachmentBuffer(input: {
  entityType: string;
  entityId: string;
  filename: string;
  content: Buffer;
  mimeType?: string | null;
  label?: string | null;
  maxBytes?: number;
  actor?: "user" | "mcp";
}): AttachmentMetadata {
  const { entityType, entityId, filename, content } = input;
  const actor = input.actor ?? "user";
  if (!isValidEntityType(entityType) || !/^[0-9a-f-]{36}$/i.test(entityId)) {
    throw new ServiceError("附件信息不完整", 400, "VALIDATION_ERROR");
  }
  if (!entityExists(entityType, entityId)) {
    throw new ServiceError("关联的记录不存在", 404, "NOT_FOUND");
  }

  const originalName = safeFilename(filename);
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
    throw new ServiceError("不支持该文件类型", 415, "UNSUPPORTED_FILE");
  }

  const effectiveMaxBytes = input.maxBytes ?? getMaxUploadBytes();
  if (content.length === 0) {
    throw new ServiceError("不能上传空文件", 400, "VALIDATION_ERROR");
  }
  if (content.length > effectiveMaxBytes) {
    const maxMb = Math.max(1, Math.round((effectiveMaxBytes / (1024 * 1024)) * 10) / 10);
    throw new ServiceError(`文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE");
  }

  // Derive inline-capable MIME strictly from the validated file extension to prevent MIME spoofing.
  const extMime = MIME_BY_EXTENSION[ext];
  const candidateMime = input.mimeType?.trim().toLowerCase() ?? "";
  const validCandidate = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(candidateMime) ? candidateMime : "";
  const resolvedMime = extMime ?? (validCandidate && !INLINE_SAFE_MIMES.has(validCandidate) ? validCandidate : "application/octet-stream");

  const uploadDir = getUploadDir();
  fs.mkdirSync(uploadDir, { recursive: true });
  const id = crypto.randomUUID();
  const storageName = `${id}${ext}`;
  const target = resolveSafePath(uploadDir, storageName);
  if (!target) {
    throw new ServiceError("附件路径无效", 400, "INVALID_PATH");
  }

  const label = (input.label ?? "").trim().slice(0, 100) || null;
  const sha256 = createHash("sha256").update(content).digest("hex");
  const now = nowIso();
  const prefix = actor === "mcp" ? "MCP " : "";

  fs.writeFileSync(target, content, { flag: "wx" });
  try {
    sqlite.transaction(() => {
      sqlite.prepare(
        "INSERT INTO attachments (id,entity_type,entity_id,original_name,storage_name,mime_type,size,sha256,label,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ).run(id, entityType, entityId, originalName, storageName, resolvedMime, content.length, sha256, label, now);
      touchTopicTimestampIfApplicable(entityType, entityId, now);
      logActivity("upload", `${prefix}上传附件：${originalName}`, entityType, entityId);
    })();
  } catch (error) {
    fs.rmSync(target, { force: true });
    throw error;
  }

  return toAttachmentMetadata({
    id,
    originalName,
    mimeType: resolvedMime,
    size: content.length,
    sha256,
    label,
    createdAt: now,
  });
}

/**
 * Delete a stored attachment record and its underlying file on disk after transaction commit.
 */
export function deleteAttachment(id: string, actor: "user" | "mcp" = "user") {
  const row = sqlite.prepare("SELECT id, storage_name, original_name, entity_type, entity_id FROM attachments WHERE id = ?")
    .get(id) as { id: string; storage_name: string; original_name: string; entity_type: string; entity_id: string } | undefined;
  if (!row) throw new ServiceError("附件不存在", 404, "NOT_FOUND");

  const uploadDir = getUploadDir();
  const filePath = resolveSafePath(uploadDir, row.storage_name);
  if (!filePath) throw new ServiceError("附件路径无效", 400, "INVALID_PATH");

  const prefix = actor === "mcp" ? "MCP " : "";
  const now = nowIso();
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM attachments WHERE id = ?").run(id);
    touchTopicTimestampIfApplicable(row.entity_type, row.entity_id, now);
    logActivity("delete", `${prefix}删除附件：${row.original_name}`, row.entity_type, row.entity_id);
  })();

  fs.rmSync(filePath, { force: true });
  return { ok: true, id: row.id, originalName: row.original_name, entityType: row.entity_type, entityId: row.entity_id };
}
