import AdmZip from "adm-zip";
import archiver from "archiver";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { createHash } from "node:crypto";
import { SECRET_SETTING_KEYS } from "@/lib/app-settings";
import { sqlite } from "@/lib/db";
import { rebuildSearchIndex } from "@/lib/search";
import { getMaxUploadBytes } from "@/lib/services/attachments";
import { ServiceError, resolveSafePath } from "@/lib/utils";

export const BACKUP_SCHEMA_VERSION = 4;
const MAX_ZIP_ENTRIES = 5000;
const MAX_DATA_JSON_BYTES = 100 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 10 * 1024 * 1024;
export const backupTables = [
  "projects", "papers", "literature_items", "research_questions", "hypotheses",
  "experiments", "experiment_runs", "findings", "artifacts", "research_topics",
  "research_steps", "patents", "growth_items", "tasks", "promotion_cycles",
  "promotion_metrics", "promotion_evidence_links", "attachments", "tags", "record_tags",
  "research_links", "record_revisions", "activity_logs", "inbox_items",
  "weekly_reviews", "settings",
] as const;

const nonEmptyCheckTables = backupTables.filter((table) => table !== "settings");

async function sha256File(filePath: string) {
  return await new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function readSnapshotTables() {
  const excludedSecrets = [...SECRET_SETTING_KEYS];
  const secretPlaceholders = excludedSecrets.map(() => "?").join(",");
  return sqlite.transaction(() =>
    Object.fromEntries(
      backupTables.map((table) => {
        if (table === "settings" && excludedSecrets.length > 0) {
          return [table, sqlite.prepare(`SELECT * FROM settings WHERE key NOT IN (${secretPlaceholders})`).all(...excludedSecrets)];
        }
        return [table, sqlite.prepare(`SELECT * FROM ${table}`).all()];
      }),
    ),
  )();
}

async function appendBackupEntries(archive: archiver.Archiver) {
  const data = readSnapshotTables();
  const exportedAt = new Date().toISOString();
  const dataBuffer = Buffer.from(JSON.stringify({ schemaVersion: BACKUP_SCHEMA_VERSION, exportedAt, tables: data }, null, 2));
  const manifest: { schemaVersion: number; exportedAt: string; files: { path: string; sha256: string; size: number }[] } = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    files: [{ path: "data.json", sha256: createHash("sha256").update(dataBuffer).digest("hex"), size: dataBuffer.length }],
  };
  archive.append(dataBuffer, { name: "data.json" });

  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  const attachments = data.attachments as Record<string, unknown>[];
  for (const item of attachments) {
    const storageName = String(item.storage_name ?? "");
    const filePath = resolveSafePath(uploadDir, storageName);
    if (!filePath || !fs.existsSync(filePath)) continue;
    const stat = fs.statSync(filePath);
    const name = `attachments/${storageName}`;
    manifest.files.push({ path: name, sha256: await sha256File(filePath), size: stat.size });
    archive.file(filePath, { name });
  }
  archive.append(JSON.stringify(manifest, null, 2), { name: "manifest.json" });
}

export async function createBackupFile(destination: string) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const archive = archiver("zip", { zlib: { level: 6 } });
  const output = fs.createWriteStream(destination, { flags: "w" });
  const done = new Promise<void>((resolve, reject) => {
    output.on("close", resolve);
    output.on("error", reject);
    archive.on("error", reject);
  });
  archive.pipe(output);
  await appendBackupEntries(archive);
  await archive.finalize();
  await done;
  return destination;
}

export async function createBackupBuffer() {
  const archive = archiver("zip", { zlib: { level: 6 } });
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  const done = new Promise<Buffer>((resolve, reject) => {
    output.on("end", () => resolve(Buffer.concat(chunks)));
    output.on("error", reject);
    archive.on("error", reject);
  });
  archive.pipe(output);
  await appendBackupEntries(archive);
  await archive.finalize();
  return done;
}

export function restoreBackupFromZip(zipBuffer: Buffer) {
  const existingCount = nonEmptyCheckTables.reduce(
    (sum, table) => sum + Number((sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count),
    0,
  );
  if (existingCount > 0) {
    throw new ServiceError("恢复仅允许在空白实例中进行。请先使用新的数据目录启动应用。", 409, "INSTANCE_NOT_EMPTY");
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new ServiceError("无法读取备份文件", 400, "INVALID_BACKUP");
  }

  const allEntries = zip.getEntries();
  if (allEntries.length > MAX_ZIP_ENTRIES) {
    throw new ServiceError("备份文件条目数量异常", 400, "INVALID_BACKUP");
  }

  const maxBackupMb = Math.max(50, Number(process.env.MAX_BACKUP_MB ?? 500));
  const maxTotalBytes = (Number.isFinite(maxBackupMb) ? maxBackupMb : 500) * 2 * 1024 * 1024;
  const maxSingleAttachmentBytes = Math.max(getMaxUploadBytes(), 100 * 1024 * 1024);

  const declaredTotal = allEntries.reduce((sum, entry) => sum + Math.max(0, Number(entry.header.size ?? 0)), 0);
  if (declaredTotal > maxTotalBytes) {
    throw new ServiceError("备份解压体积超出安全上限", 413, "FILE_TOO_LARGE");
  }

  const dataEntry = zip.getEntry("data.json");
  const manifestEntry = zip.getEntry("manifest.json");
  if (!dataEntry || !manifestEntry) {
    throw new ServiceError("备份缺少数据或校验清单", 400, "INVALID_BACKUP");
  }
  if (dataEntry.header.size > MAX_DATA_JSON_BYTES || manifestEntry.header.size > MAX_MANIFEST_BYTES) {
    throw new ServiceError("备份解压体积超出安全上限", 413, "FILE_TOO_LARGE");
  }

  const dataRaw = dataEntry.getData();
  const manifestRaw = manifestEntry.getData();
  if (dataRaw.length > MAX_DATA_JSON_BYTES || manifestRaw.length > MAX_MANIFEST_BYTES) {
    throw new ServiceError("备份解压体积超出安全上限", 413, "FILE_TOO_LARGE");
  }

  let payload: { schemaVersion: number; tables: Record<string, Record<string, unknown>[]> };
  let manifest: { schemaVersion: number; files: { path: string; sha256: string }[] };
  try {
    payload = JSON.parse(dataRaw.toString("utf8"));
    manifest = JSON.parse(manifestRaw.toString("utf8"));
  } catch {
    throw new ServiceError("备份数据格式无效", 400, "INVALID_BACKUP");
  }

  if (![1, 2, 3, BACKUP_SCHEMA_VERSION].includes(payload.schemaVersion) || ![1, 2, 3, BACKUP_SCHEMA_VERSION].includes(manifest.schemaVersion)) {
    throw new ServiceError("备份版本与当前程序不兼容", 409, "BACKUP_VERSION_MISMATCH");
  }
  if (!Array.isArray(manifest.files) || !manifest.files.some((item) => item.path === "data.json")) {
    throw new ServiceError("校验清单缺少 data.json 条目", 400, "INVALID_BACKUP");
  }

  let totalExtractedBytes = 0;
  const extractedEntries = new Map<string, Buffer>();
  for (const item of manifest.files) {
    if (item.path !== "data.json" && !/^attachments\/[^/\\]+$/.test(item.path)) {
      throw new ServiceError("备份包含不安全路径", 400, "INVALID_BACKUP");
    }
    if (item.path.includes("..") || path.isAbsolute(item.path)) {
      throw new ServiceError("备份包含不安全路径", 400, "INVALID_BACKUP");
    }
    const entry = zip.getEntry(item.path);
    if (!entry) throw new ServiceError(`备份缺少 ${item.path}`, 400, "INVALID_BACKUP");
    const limit = item.path === "data.json" ? MAX_DATA_JSON_BYTES : maxSingleAttachmentBytes;
    if (entry.header.size > limit) {
      throw new ServiceError("备份解压体积超出安全上限", 413, "FILE_TOO_LARGE");
    }
    const entryBuffer = item.path === "data.json" ? dataRaw : entry.getData();
    if (entryBuffer.length > limit) {
      throw new ServiceError("备份解压体积超出安全上限", 413, "FILE_TOO_LARGE");
    }
    totalExtractedBytes += entryBuffer.length;
    if (totalExtractedBytes > maxTotalBytes) {
      throw new ServiceError("备份解压体积超出安全上限", 413, "FILE_TOO_LARGE");
    }
    const actual = createHash("sha256").update(entryBuffer).digest("hex");
    if (actual !== item.sha256) throw new ServiceError(`文件校验失败：${item.path}`, 400, "BACKUP_CHECKSUM_FAILED");
    if (item.path.startsWith("attachments/")) {
      extractedEntries.set(item.path, entryBuffer);
    }
  }

  const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads"));
  fs.mkdirSync(uploadDir, { recursive: true });
  const stagingDir = path.join(uploadDir, `.restore-${crypto.randomUUID()}`);
  const attachmentFiles = manifest.files.filter((item) => item.path.startsWith("attachments/"));

  try {
    if (attachmentFiles.length > 0) {
      fs.mkdirSync(stagingDir, { recursive: true });
      for (const item of attachmentFiles) {
        const name = path.basename(item.path);
        const finalPath = resolveSafePath(uploadDir, name);
        if (!finalPath) throw new ServiceError(`附件文件名无效：${name}`, 400, "INVALID_BACKUP");
        if (fs.existsSync(finalPath)) throw new ServiceError(`目标附件已存在：${name}`, 409, "RESTORE_CONFLICT");
        fs.writeFileSync(path.join(stagingDir, name), extractedEntries.get(item.path)!, { flag: "wx" });
      }
    }

    sqlite.transaction(() => {
      for (const table of backupTables) {
        const rows = payload.tables?.[table] ?? [];
        const allowed = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name);
        const verb = table === "settings" ? "INSERT OR REPLACE" : "INSERT";
        for (const row of rows) {
          if (table === "settings" && SECRET_SETTING_KEYS.has(String(row.key ?? ""))) continue;
          const entries = Object.entries(row).filter(([key]) => allowed.includes(key));
          if (!entries.length) continue;
          sqlite.prepare(`${verb} INTO ${table} (${entries.map(([key]) => `"${key}"`).join(",")}) VALUES (${entries.map(() => "?").join(",")})`)
            .run(...entries.map(([, value]) => value));
        }
      }
      rebuildSearchIndex();

      const movedPaths: string[] = [];
      try {
        for (const item of attachmentFiles) {
          const name = path.basename(item.path);
          const finalPath = resolveSafePath(uploadDir, name)!;
          fs.renameSync(path.join(stagingDir, name), finalPath);
          movedPaths.push(finalPath);
        }
      } catch (moveError) {
        for (const moved of movedPaths) {
          fs.rmSync(moved, { force: true });
        }
        throw moveError;
      }
    })();

    return { ok: true, restoredTables: backupTables.length };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(`恢复失败：${error instanceof Error ? error.message : "未知错误"}`, 400, "RESTORE_FAILED");
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}
