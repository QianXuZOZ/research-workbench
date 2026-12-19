import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { deleteStep, getStepContext, recordStepResult, restoreStepRevision, updateStep } from "@/lib/services/explore";
import { ServiceError, jsonError } from "@/lib/utils";

function handleError(error: unknown) {
  if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
  throw error;
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  try {
    return Response.json(getStepContext(id));
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return jsonError("请求内容无效");
  try {
    if (body.mode === "result") {
      return Response.json(recordStepResult(id, body, "user"));
    }
    if (Object.keys(body).length === 1 && typeof body.restoreRevisionId === "string" && body.restoreRevisionId) {
      return Response.json({ item: restoreStepRevision(id, body.restoreRevisionId, "user") });
    }
    return Response.json({ item: updateStep(id, body, "user") });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const cascade = request.nextUrl.searchParams.get("cascade") === "1";
  try {
    return Response.json(deleteStep(id, { cascade }, "user"));
  } catch (error) {
    return handleError(error);
  }
}
