import { NextRequest } from "next/server";
import { getRecordDetailData } from "@/lib/record-data";
import { isRecordType } from "@/lib/records";
import { requireApiSession } from "@/lib/security";
import { archiveRecord, deleteRecord, restoreRecordRevision, updateRecord } from "@/lib/services/records";
import { ServiceError, jsonError } from "@/lib/utils";

function handleError(error: unknown) {
  if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
  throw error;
}

export async function GET(_request: NextRequest, context: { params: Promise<{ type: string; id: string }> }) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const { type, id } = await context.params;
  if (!isRecordType(type)) return jsonError("未知记录类型", 404, "NOT_FOUND");
  const detail = getRecordDetailData(type, id);
  if (!detail) return jsonError("记录不存在", 404, "NOT_FOUND");
  return Response.json(detail);
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ type: string; id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { type, id } = await context.params;
  if (!isRecordType(type)) return jsonError("未知记录类型", 404, "NOT_FOUND");
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return jsonError("请求内容无效");
  try {
    if (Object.keys(body).length === 1 && "archived" in body) {
      return Response.json({ item: archiveRecord(type, id, Boolean(body.archived), "user") });
    }
    if (Object.keys(body).length === 1 && typeof body.restoreRevisionId === "string" && body.restoreRevisionId) {
      return Response.json({ item: restoreRecordRevision(type, id, body.restoreRevisionId, "user") });
    }
    return Response.json({ item: updateRecord(type, id, body, "user") });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ type: string; id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { type, id } = await context.params;
  if (!isRecordType(type)) return jsonError("未知记录类型", 404, "NOT_FOUND");
  try {
    return Response.json(deleteRecord(type, id));
  } catch (error) {
    return handleError(error);
  }
}
