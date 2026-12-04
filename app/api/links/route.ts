import { NextRequest } from "next/server";
import { z } from "zod";
import { requireApiSession } from "@/lib/security";
import { createLink, deleteLink } from "@/lib/services/links";
import { ServiceError, jsonError } from "@/lib/utils";

const schema = z.object({
  sourceType: z.string().trim().min(1).max(30),
  sourceId: z.string().uuid(),
  targetType: z.string().trim().min(1).max(30),
  targetId: z.string().uuid(),
  relation: z.string().trim().min(1).max(60).default("related"),
});

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("关联记录无效", 400, "VALIDATION_ERROR");
  try {
    const link = createLink(parsed.data);
    return Response.json({ id: link.id }, { status: 201 });
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("缺少关联标识");
  try {
    return Response.json(deleteLink(id));
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}
