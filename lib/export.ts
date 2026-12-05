import type { AppSettings } from "@/lib/app-settings";
import { ModuleConfig, getStatusLabel } from "@/lib/module-config";
import type { getPromotionOverview } from "@/lib/promotion";

function escapeBibValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/[{}]/g, (m) => `\\${m}`).replace(/\s+/g, " ").trim();
}

function makeCiteKey(item: Record<string, unknown>, index: number): string {
  const authors = String(item.authors ?? "").split(/[;；,，]/)[0]?.trim() ?? "";
  const asciiAuthor = authors.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16) || "ref";
  const year = item.year ? String(item.year) : "nd";
  const shortId = String(item.id ?? index).replace(/[^a-zA-Z0-9]/g, "").slice(0, 6);
  return `${asciiAuthor}${year}_${shortId}`.toLowerCase();
}

function mapBibEntryType(venueType: string): string {
  if (venueType === "journal") return "article";
  if (venueType === "conference") return "inproceedings";
  if (venueType === "book") return "book";
  if (venueType === "thesis") return "phdthesis";
  return "misc";
}

export function formatBibtexExport(items: Record<string, unknown>[], type: "literature" | "papers"): string {
  const blocks = items.map((item, idx) => {
    const raw = typeof item.bibtex === "string" ? item.bibtex.trim() : "";
    if (type === "literature" && raw.startsWith("@")) {
      return raw;
    }

    const venueType = String(item.venueType ?? item.venue_type ?? "other");
    const entryType = mapBibEntryType(venueType);
    const key = makeCiteKey(item, idx);
    const fields: [string, string][] = [];

    const title = String(item.title ?? "").trim();
    if (title) fields.push(["title", `{${escapeBibValue(title)}}`]);

    const rawAuthors = String(item.authors ?? "").trim();
    if (rawAuthors) {
      const normalizedAuthors = rawAuthors
        .split(/[;；]/)
        .map((a) => a.trim())
        .filter(Boolean)
        .join(" and ");
      if (normalizedAuthors) fields.push(["author", normalizedAuthors]);
    }

    const venue = String(item.venue ?? "").trim();
    if (venue) {
      const venueField = entryType === "article" ? "journal" : entryType === "inproceedings" ? "booktitle" : "howpublished";
      fields.push([venueField, venue]);
    }

    if (item.year) fields.push(["year", String(item.year)]);
    if (item.doi) fields.push(["doi", String(item.doi).trim()]);
    if (item.url) fields.push(["url", String(item.url).trim()]);
    if (item.keywords) {
      const kw = String(item.keywords).split(/[;；]/).map((k) => k.trim()).filter(Boolean).join(", ");
      if (kw) fields.push(["keywords", kw]);
    }
    if (item.abstract) fields.push(["abstract", String(item.abstract).trim()]);

    const body = fields.map(([k, v]) => `  ${k} = {${escapeBibValue(v)}}`).join(",\n");
    return `@${entryType}{${key},\n${body}\n}`;
  });

  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

function sanitizeCsvCell(raw: unknown, isNumeric = false): string {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  // Neutralize Excel/Calc formula injection while preserving plain negative numbers
  if (/^[=+\-@\t\r]/.test(str)) {
    const plainNegativeNumber = isNumeric && /^-\d+(?:\.\d+)?$/.test(str);
    if (!plainNegativeNumber) {
      str = `'${str}`;
    }
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatCsvExport(items: Record<string, unknown>[], config: ModuleConfig): string {
  const fields = config.fields;
  const headers = ["ID", ...fields.map((f) => f.label), "创建时间", "更新时间", "归档时间"];

  const rows = items.map((item) => {
    const cols: string[] = [sanitizeCsvCell(item.id)];
    for (const field of fields) {
      const val = item[field.key];
      if (field.key === "status" && val) {
        cols.push(sanitizeCsvCell(getStatusLabel(config.type, String(val))));
      } else {
        cols.push(sanitizeCsvCell(val, field.type === "number"));
      }
    }
    cols.push(sanitizeCsvCell(item.createdAt ?? item.created_at));
    cols.push(sanitizeCsvCell(item.updatedAt ?? item.updated_at));
    cols.push(sanitizeCsvCell(item.archivedAt ?? item.archived_at));
    return cols.join(",");
  });

  return `\uFEFF${headers.map((h) => sanitizeCsvCell(h)).join(",")}\r\n${rows.join("\r\n")}\r\n`;
}

export function formatPromotionMarkdown(
  cycles: ReturnType<typeof getPromotionOverview>,
  settings: Pick<AppSettings, "workbenchName" | "displayName" | "institution" | "researchDirection">,
): string {
  const lines: string[] = [];
  const generated = new Date().toISOString().slice(0, 10);

  lines.push(`# ${settings.workbenchName} · 晋升与阶段成果汇总`);
  lines.push("");
  lines.push(`- 申报人：${settings.displayName || "研究者"}`);
  if (settings.institution) lines.push(`- 所属机构：${settings.institution}`);
  if (settings.researchDirection) lines.push(`- 研究方向：${settings.researchDirection}`);
  lines.push(`- 导出日期：${generated}`);
  lines.push("");

  if (!cycles.length) {
    lines.push("> 当前暂无激活的晋升评审周期。");
    return lines.join("\n") + "\n";
  }

  for (const cycle of cycles) {
    lines.push(`## ${cycle.title}`);
    lines.push("");
    lines.push(`- 目标职级：${cycle.target_role ?? "未设置"}`);
    lines.push(`- 评估窗口：${cycle.starts_at ?? "未限"} 至 ${cycle.due_at ?? "未限"}`);
    lines.push(`- 综合完成度：**${cycle.progress}%**（必达缺口：${cycle.requiredGaps} 项）`);
    if (cycle.notes) lines.push(`- 周期说明：${cycle.notes}`);
    lines.push("");

    lines.push("### 指标清单");
    lines.push("");
    lines.push("| 类别 | 指标 | 当前值 | 目标值 | 完成率 | 权重 | 必达 |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | :---: |");
    for (const metric of cycle.metrics) {
      lines.push(
        `| ${metric.category} | ${metric.name} | ${metric.current} | ${metric.target} | ${Math.round(metric.ratio * 100)}% | ${Number(metric.weight).toFixed(1)} | ${metric.required ? "是" : "否"} |`,
      );
    }
    lines.push("");

    lines.push("### 支撑证据明细");
    lines.push("");
    for (const metric of cycle.metrics) {
      const autoEv = metric.evidence ?? [];
      const manualEv = (metric.manualEvidence ?? []) as { title: string; entityType: string; note?: string | null }[];
      if (!autoEv.length && !manualEv.length && !metric.evidence_notes) continue;
      lines.push(`#### ${metric.name}（${metric.current} / ${metric.target}）`);
      if (metric.source_type !== "manual" && metric.filterLabel) lines.push(`- 统计口径：${metric.filterLabel}`);
      if (metric.evidence_notes) lines.push(`- 补充说明：${metric.evidence_notes}`);
      for (const ev of autoEv) {
        lines.push(`- [自动匹配] ${ev.title}${ev.date ? `（${ev.date}）` : ""}`);
      }
      for (const ev of manualEv) {
        lines.push(`- [显式关联] ${ev.title}${ev.note ? ` · ${ev.note}` : ""}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}
