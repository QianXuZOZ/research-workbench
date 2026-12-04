import { NextRequest } from "next/server";
import { restoreBackupFromZip } from "@/lib/backup";
import { requireApiSession } from "@/lib/security";
import { ServiceError, jsonError } from "@/lib/utils";

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".zip")) {
    return jsonError("请选择工作台备份 ZIP", 400, "VALIDATION_ERROR");
  }
  const maxMb = Math.max(10, Number(process.env.MAX_BACKUP_MB ?? 500));
  const maxBytes = (Number.isFinite(maxMb) ? maxMb : 500) * 1024 * 1024;
  if (file.size > maxBytes) {
    return jsonError(`备份文件不能超过 ${maxMb} MB`, 413, "FILE_TOO_LARGE");
  }
  try {
    const result = restoreBackupFromZip(Buffer.from(await file.arrayBuffer()));
    return Response.json(result);
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    return jsonError(`恢复失败：${error instanceof Error ? error.message : "未知错误"}`, 400, "RESTORE_FAILED");
  }
}
