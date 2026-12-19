import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { createTask } from "@/lib/services/tasks";
import { listTaskItems } from "@/lib/task-data";
import { ServiceError, jsonError, parseBoundedInt } from "@/lib/utils";

export async function GET(request: NextRequest) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const params = request.nextUrl.searchParams;
  return Response.json({
    items: listTaskItems({
      status: params.get("status"),
      filter: params.get("filter"),
      entityType: params.get("entityType"),
      entityId: params.get("entityId"),
      from: params.get("from"),
      to: params.get("to"),
      archived: params.get("archived") === "true",
      limit: parseBoundedInt(params.get("limit"), 200, 1, 200),
    }),
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const body = await request.json().catch(() => null);
  try {
    const item = createTask(body, "user");
    return Response.json({ item }, { status: 201 });
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}
