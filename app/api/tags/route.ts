import { NextRequest } from "next/server";
import { z } from "zod";
import { requireApiSession } from "@/lib/security";
import { deleteTag, getEntityTags, listTags, setEntityTags } from "@/lib/services/tags";
import { ServiceError, jsonError } from "@/lib/utils";

const setTagsSchema = z.object({
  entityType: z.string().trim().min(1).max(30),
  entityId: z.string().uuid(),
  tags: z.array(z.string().trim().max(40)).max(20),
  color: z.string().trim().max(20).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;
  const entityType = request.nextUrl.searchParams.get("entityType");
  const entityId = request.nextUrl.searchParams.get("entityId");
  if (entityType && entityId) {
    return Response.json({ items: getEntityTags(entityType, entityId) });
  }
  return Response.json({ items: listTags() });
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const parsed = setTagsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "标签参数无效", 400, "VALIDATION_ERROR");
  }
  try {
    const items = setEntityTags(parsed.data.entityType, parsed.data.entityId, parsed.data.tags, parsed.data.color);
    return Response.json({ items });
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id) return jsonError("缺少标签标识", 400, "VALIDATION_ERROR");
  try {
    return Response.json(deleteTag(id));
  } catch (error) {
    if (error instanceof ServiceError) return jsonError(error.message, error.status, error.code, error.fields);
    throw error;
  }
}
