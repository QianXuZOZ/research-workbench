import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { archiveTask, deleteTask, restoreTaskRevision, updateTask } from "@/lib/services/tasks";
import { ServiceError, jsonError } from "@/lib/utils";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return jsonError("请检查任务内容", 400, "VALIDATION_ERROR");
  try {
    if (Object.keys(body).length === 1 && "archived" in body) {
      return Response.json({ item: archiveTask(id, Boolean(body.archived), "user") });
    }
    if (Object.keys(body).length === 1 && typeof body.restoreRevisionId === "string" && body.restoreRevisionId) {
      return Response.json({ item: restoreTaskRevision(id, body.restoreRevisionId, "user") });
    }
    return Response.json({ item: updateTask(id, body, "user") });
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  try {
    return Response.json(deleteTask(id));
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}
