import { NextRequest } from "next/server";
import { z } from "zod";
import { lookupLiteratureMetadata } from "@/lib/literature-lookup";
import { requireApiSession } from "@/lib/security";
import { ServiceError, jsonError } from "@/lib/utils";

const schema = z.object({
  query: z.string().trim().min(3, "请输入 DOI 或 arXiv 编号").max(500),
});

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "检索参数无效", 400, "VALIDATION_ERROR");
  }

  try {
    const result = await lookupLiteratureMetadata(parsed.data.query);
    return Response.json(result);
  } catch (error) {
    if (error instanceof ServiceError) {
      return jsonError(error.message, error.status, error.code, error.fields);
    }
    return jsonError("检索文献元数据失败", 500, "INTERNAL_ERROR");
  }
}
