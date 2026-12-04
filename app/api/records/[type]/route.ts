import { NextRequest } from "next/server";
import { listRecordPage } from "@/lib/record-data";
import { isRecordType } from "@/lib/records";
import { requireApiSession } from "@/lib/security";
import { createRecord } from "@/lib/services/records";
import { ServiceError, jsonError, parseBoundedInt } from "@/lib/utils";

function handleError(error: unknown) {
  if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
  throw error;
}

export async function GET(request: NextRequest, context: { params: Promise<{ type: string }> }) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const { type } = await context.params;
  if (!isRecordType(type)) return jsonError("未知记录类型", 404, "NOT_FOUND");
  const params = request.nextUrl.searchParams;
  return Response.json(listRecordPage(type, {
    query: params.get("q") ?? "",
    status: params.get("status") ?? "",
    archived: params.get("archived") === "true",
    limit: parseBoundedInt(params.get("limit"), 100, 1, 200),
    offset: parseBoundedInt(params.get("offset"), 0, 0, 100_000),
  }));
}

export async function POST(request: NextRequest, context: { params: Promise<{ type: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { type } = await context.params;
  if (!isRecordType(type)) return jsonError("未知记录类型", 404, "NOT_FOUND");
  const body = await request.json().catch(() => null);
  try {
    const item = createRecord(type, body, "user");
    return Response.json({ item }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
