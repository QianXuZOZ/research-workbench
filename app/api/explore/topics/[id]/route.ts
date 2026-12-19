import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { archiveTopic, deleteTopic, getTopicTree, restoreTopicRevision, updateTopic } from "@/lib/services/explore";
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
    return Response.json(getTopicTree(id, { includeContent: true, includePruned: true }));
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
    if (Object.keys(body).length === 1 && "archived" in body) {
      return Response.json({ item: archiveTopic(id, Boolean(body.archived), "user") });
    }
    if (Object.keys(body).length === 1 && typeof body.restoreRevisionId === "string" && body.restoreRevisionId) {
      return Response.json({ item: restoreTopicRevision(id, body.restoreRevisionId, "user") });
    }
    return Response.json({ item: updateTopic(id, body, "user") });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  try {
    return Response.json(deleteTopic(id, "user"));
  } catch (error) {
    return handleError(error);
  }
}
