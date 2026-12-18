import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { createTopic, listTopics, resolveTopicIdForStep } from "@/lib/services/explore";
import { ServiceError, jsonError } from "@/lib/utils";

function handleError(error: unknown) {
  if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
  throw error;
}

export async function GET(request: NextRequest) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const sp = request.nextUrl.searchParams;
  const archived = sp.get("archived") === "1";
  const status = sp.get("status") ?? undefined;
  const query = sp.get("q") ?? undefined;
  const stepId = sp.get("stepId")?.trim();
  const resolvedTopicId = stepId ? resolveTopicIdForStep(stepId) : null;
  const items = listTopics({ status, archived, query });
  return Response.json({ items, resolvedTopicId });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return jsonError("请求内容无效");
  try {
    return Response.json({ item: createTopic(body, "user") }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
