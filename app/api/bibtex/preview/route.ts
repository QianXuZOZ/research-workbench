import { NextRequest } from "next/server";
import { findLiteratureDuplicates, parseBibtex } from "@/lib/bibtex";
import { requireApiSession } from "@/lib/security";
import { jsonError } from "@/lib/utils";

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const body = await request.json().catch(() => null) as { bibtex?: string } | null;
  if (!body?.bibtex || body.bibtex.length > 5_000_000) return jsonError("BibTeX 内容为空或超过 5 MB", 400, "VALIDATION_ERROR");
  const entries = parseBibtex(body.bibtex);
  if (!entries.length) return jsonError("没有识别到有效的 BibTeX 条目", 400, "BIBTEX_PARSE_ERROR");
  return Response.json({ items: findLiteratureDuplicates(entries) });
}
