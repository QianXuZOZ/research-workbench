import { NextRequest } from "next/server";
import { getAllSettings } from "@/lib/app-settings";
import { formatPromotionMarkdown } from "@/lib/export";
import { getPromotionOverview } from "@/lib/promotion";
import { requireApiSession } from "@/lib/security";
import { jsonError } from "@/lib/utils";

export async function GET(request: NextRequest) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;

  const cycleId = request.nextUrl.searchParams.get("cycleId")?.trim() ?? "";
  let cycles = getPromotionOverview();
  if (cycleId) {
    cycles = cycles.filter((c) => c.id === cycleId);
    if (!cycles.length) {
      return jsonError("未找到对应的晋升评审周期", 404, "NOT_FOUND");
    }
  }

  const settings = getAllSettings();
  const markdown = formatPromotionMarkdown(cycles, settings);
  const stamp = new Date().toISOString().slice(0, 10);

  return new Response(markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="promotion-summary-${stamp}.md"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
