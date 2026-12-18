import { NextRequest } from "next/server";
import { requireApiSession } from "@/lib/security";
import { addChildSteps } from "@/lib/services/explore";
import { ServiceError, jsonError } from "@/lib/utils";

function handleError(error: unknown) {
  if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
  throw error;
}

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return jsonError("请求内容无效");

  const payload = Array.isArray(body.steps)
    ? body
    : {
        topicId: body.topicId,
        parentStepId: body.parentStepId ?? null,
        steps: [
          {
            title: body.title,
            goal: body.goal,
            plan: body.plan,
            successCriteria: body.successCriteria,
            status: body.status,
            sortOrder: body.sortOrder,
          },
        ],
      };

  try {
    return Response.json(addChildSteps(payload, "user"), { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
