import { NextRequest } from "next/server";
import { formatBibtexExport, formatCsvExport } from "@/lib/export";
import { modules } from "@/lib/module-config";
import { listRecordPage } from "@/lib/record-data";
import { requireApiSession } from "@/lib/security";
import { jsonError } from "@/lib/utils";

export async function GET(request: NextRequest, context: { params: Promise<{ type: string }> }) {
  const auth = await requireApiSession();
  if ("response" in auth) return auth.response;

  const { type } = await context.params;
  const config = modules[type];
  if (!config) return jsonError("未知模块类型", 404, "UNKNOWN_MODULE");

  const format = (request.nextUrl.searchParams.get("format") ?? "csv").toLowerCase();
  if (format !== "csv" && format !== "bibtex") {
    return jsonError("不支持的导出格式", 400, "INVALID_FORMAT");
  }
  if (format === "bibtex" && type !== "literature" && type !== "papers") {
    return jsonError("仅文献库与论文成果支持 BibTeX 导出", 400, "UNSUPPORTED_FORMAT");
  }

  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const status = request.nextUrl.searchParams.get("status")?.trim() ?? "";
  const archived = request.nextUrl.searchParams.get("archived") === "true";

  const { items } = listRecordPage(config.type, { query: q, status, archived, limit: 2000, offset: 0 });
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (format === "bibtex") {
    const bibtex = formatBibtexExport(items, type as "literature" | "papers");
    return new Response(bibtex, {
      headers: {
        "Content-Type": "application/x-bibtex; charset=utf-8",
        "Content-Disposition": `attachment; filename="${type}-${dateStamp}.bib"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const csv = formatCsvExport(items, config);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${type}-${dateStamp}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
