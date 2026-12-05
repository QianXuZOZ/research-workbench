import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-iteration-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("Markdown & LaTeX AST parser", () => {
  it("parses headings, task lists, tables, code blocks, math, and neutralizes unsafe links", async () => {
    const { parseMarkdown, isSafeMarkdownUrl } = await import("@/lib/markdown");

    expect(isSafeMarkdownUrl("https://ieee.org/paper")).toBe(true);
    expect(isSafeMarkdownUrl("/papers/123")).toBe(true);
    expect(isSafeMarkdownUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeMarkdownUrl("data:text/html,<script>alert(1)</script>")).toBe(false);

    const sample = [
      "# 实验分析",
      "",
      "- [x] 完成 $E = mc^2$ 验证",
      "- [ ] 预算 $100 and $200 保持纯文本，安全链接 [文档](javascript:alert(1)) 与 [主页](https://example.test)",
      "",
      "$$",
      "P = V \\cdot I \\cdot \\cos\\varphi",
      "$$",
      "",
      "| 工况 | 误差 |",
      "| --- | --- |",
      "| Case A | 1.2% |",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const blocks = parseMarkdown(sample);
    expect(blocks.map((b) => b.type)).toEqual(["heading", "list", "mathBlock", "table", "code"]);

    const listBlock = blocks[1];
    if (listBlock.type === "list") {
      expect(listBlock.items[0].checked).toBe(true);
      expect(listBlock.items[0].children.some((c) => c.type === "mathInline" && c.value === "E = mc^2")).toBe(true);
      expect(listBlock.items[1].checked).toBe(false);
      // Currency "$100 and $200" must not be parsed as mathInline
      expect(listBlock.items[1].children.some((c) => c.type === "mathInline")).toBe(false);
      // javascript: link stripped to text, https: kept as link
      const links = listBlock.items[1].children.filter((c) => c.type === "link");
      expect(links).toHaveLength(1);
      if (links[0].type === "link") {
        expect(links[0].href).toBe("https://example.test");
      }
    }
  });
});

describe("DOI / arXiv metadata lookup", () => {
  it("detects identifiers, parses Crossref/arXiv payloads, detects duplicates, and validates input", async () => {
    const { detectLiteratureIdentifier, lookupLiteratureMetadata } = await import("@/lib/literature-lookup");
    const { createRecord, archiveRecord } = await import("@/lib/services/records");

    expect(detectLiteratureIdentifier("https://doi.org/10.1109/TPWRS.2026.123456")).toEqual({
      kind: "doi",
      value: "10.1109/TPWRS.2026.123456",
    });
    expect(detectLiteratureIdentifier("https://arxiv.org/pdf/2401.12345v2.pdf")).toEqual({
      kind: "arxiv",
      value: "2401.12345v2",
    });
    expect(detectLiteratureIdentifier("http://127.0.0.1:8080/internal")).toBeNull();

    await expect(lookupLiteratureMetadata("http://127.0.0.1:8080/internal")).rejects.toThrow(/有效的 DOI/);

    const existing = createRecord("literature", {
      title: "Grid-Forming Stability Control",
      doi: "10.1109/TPWRS.2026.123456",
      year: 2026,
    });
    archiveRecord("literature", existing.id as string, true);

    const mockCrossrefFetch = (async () =>
      new Response(
        JSON.stringify({
          message: {
            title: ["Grid-Forming Stability Control"],
            author: [{ family: "Zhang", given: "Wei" }, { family: "Li", given: "Ming" }],
            "container-title": ["IEEE Transactions on Power Systems"],
            type: "journal-article",
            "published-print": { "date-parts": [[2026, 3, 1]] },
            DOI: "10.1109/TPWRS.2026.123456",
            abstract: "<jats:p>Transient <b>stability</b> model.</jats:p>",
            subject: ["Power Systems", "Grid Forming"],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const doiResult = await lookupLiteratureMetadata("10.1109/TPWRS.2026.123456", mockCrossrefFetch);
    expect(doiResult.source).toBe("crossref");
    expect(doiResult.item.venueType).toBe("journal");
    expect(doiResult.item.authors).toBe("Zhang, Wei; Li, Ming");
    expect(doiResult.item.abstract).toBe("Transient stability model.");
    expect(doiResult.duplicateId).toBe(existing.id);
    expect(doiResult.duplicateArchived).toBe(true);

    const mockArxivFetch = (async () =>
      new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
          <entry>
            <id>http://arxiv.org/abs/2401.12345v1</id>
            <published>2024-01-22T00:00:00Z</published>
            <title>Autonomous Inverter Protection</title>
            <summary>Method for fault ride-through.</summary>
            <author><name>Alice Chen</name></author>
            <category term="eess.SY" />
          </entry>
        </feed>`,
        { status: 200, headers: { "Content-Type": "application/xml" } },
      )) as unknown as typeof fetch;

    const arxivResult = await lookupLiteratureMetadata("arXiv:2401.12345", mockArxivFetch);
    expect(arxivResult.source).toBe("arxiv");
    expect(arxivResult.item.title).toBe("Autonomous Inverter Protection");
    expect(arxivResult.item.year).toBe(2024);
    expect(arxivResult.item.venueType).toBe("preprint");
    expect(arxivResult.duplicateId).toBeNull();
  });
});

describe("BibTeX, CSV, and Promotion Markdown exports", () => {
  it("exports formula-safe CSV with UTF-8 BOM, valid BibTeX, and structured Promotion Markdown", async () => {
    const { formatBibtexExport, formatCsvExport, formatPromotionMarkdown } = await import("@/lib/export");
    const { modules } = await import("@/lib/module-config");
    const { DEFAULT_SETTINGS } = await import("@/lib/app-settings");

    const csv = formatCsvExport(
      [
        {
          id: "r1",
          title: "=cmd|' /C calc'!A0",
          status: "completed",
          progress: 100,
          funding: -12.5,
          createdAt: "2026-12-01",
          updatedAt: "2026-12-02",
        },
      ],
      modules.projects,
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=cmd");
    expect(csv).toContain("已结项");
    expect(csv).toContain("-12.5");

    const bib = formatBibtexExport(
      [
        {
          id: "p1",
          title: "Transient Protection for GFM",
          authors: "Xu, Qian; Wang, Lei",
          venue: "IEEE TPWRD",
          venueType: "journal",
          year: 2026,
          doi: "10.1109/TPWRD.2026.1",
        },
      ],
      "papers",
    );
    expect(bib).toContain("@article{xu2026_p1,");
    expect(bib).toContain("author = {Xu, Qian and Wang, Lei}");

    const md = formatPromotionMarkdown(
      [
        {
          id: "c1",
          title: "2026 职称评审",
          target_role: "副研究员",
          status: "active",
          starts_at: "2026-01-01",
          due_at: "2026-12-31",
          notes: null,
          progress: 80,
          requiredGaps: 0,
          metrics: [
            {
              id: "m1",
              cycle_id: "c1",
              category: "论文",
              name: "SCI 期刊论文",
              metric_type: "count",
              source_type: "papers",
              source_filter: null,
              target_value: 2,
              manual_value: 0,
              weight: 1,
              required: 1,
              evidence_notes: null,
              current: 2,
              target: 2,
              ratio: 1,
              score: 1,
              met: true,
              filterLabel: "已发表",
              effectiveStatuses: ["published"],
              inProgressCount: 0,
              evidence: [{ id: "p1", type: "papers", title: "GFM Paper", status: "published", date: "2026-05-01" }],
              manualEvidence: [],
            },
          ],
        },
      ],
      DEFAULT_SETTINGS,
    );
    expect(md).toContain("# 电研工作台 · 晋升与阶段成果汇总");
    expect(md).toContain("| 论文 | SCI 期刊论文 | 2 | 2 | 100% | 1.0 | 是 |");
    expect(md).toContain("[自动匹配] GFM Paper");
  });
});

describe("Historical weekly reviews, ICS calendar, and focus enrichment", () => {
  it("supports historical review queries, calendar token rotation/hiding, and RFC 5545 output", async () => {
    const { sqlite } = await import("@/lib/db");
    const { saveWeeklyReview } = await import("@/lib/weekly-review");
    const { getWeeklyReviewData, getFocusData } = await import("@/lib/workflow-data");
    const { createRecord } = await import("@/lib/services/records");
    const { createTask } = await import("@/lib/services/tasks");
    const { rotateCalendarToken, getCalendarToken, revokeCalendarToken, getAllSettings } = await import("@/lib/app-settings");
    const { buildCalendarIcs, collectWorkbenchCalendarEvents } = await import("@/lib/ics");

    saveWeeklyReview({ periodStart: "2026-10-05", periodEnd: "2026-10-11", reflection: "十月首周复盘", nextFocus: "完成模型推导" }, "web");
    const histData = getWeeklyReviewData("2026-10-07");
    expect(histData.start).toBe("2026-10-05");
    expect(histData.end).toBe("2026-10-11");
    expect(histData.review?.reflection).toBe("十月首周复盘");
    expect(histData.history.some((h) => h.period_start === "2026-10-05")).toBe(true);

    const proj = createRecord("projects", { title: "ICS 联动项目", status: "active", endDate: "2026-12-28" });
    createTask({ title: "提交阶段报告", priority: "urgent", dueAt: "2020-05-01", entityType: "projects", entityId: proj.id });

    const focus = getFocusData();
    const matchedTask = focus.todayTasks.find((t) => t.title === "提交阶段报告");
    expect(matchedTask?.entityTitle).toBe("ICS 联动项目");

    const token = rotateCalendarToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(getCalendarToken()).toBe(token);
    expect("calendarToken" in getAllSettings()).toBe(false);

    const events = collectWorkbenchCalendarEvents();
    expect(events.some((ev) => ev.title.includes("提交阶段报告") && ev.date === "2020-05-01")).toBe(true);
    expect(events.some((ev) => ev.title.includes("ICS 联动项目") && ev.date === "2026-12-28")).toBe(true);

    const ics = buildCalendarIcs(events, "测试日历");
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20200501\r\n");
    expect(ics).toContain("END:VCALENDAR\r\n");

    revokeCalendarToken();
    expect(getCalendarToken()).toBeNull();
    void sqlite;
  });
});

describe("Experiment run multi-condition comparison", () => {
  it("parses JSON and KV metrics cleanly, detects differences, and flags lowest errorMetric", async () => {
    const { parseKeyValueMetrics, buildRunComparison } = await import("@/lib/run-compare");

    expect(parseKeyValueMetrics('{"Kp": 1.2, "D": 18}')).toEqual({ Kp: "1.2", D: "18" });
    expect(parseKeyValueMetrics("- 阻尼系数 D: 18\n恢复时间 = 0.21s; THD：1.8%\nhttps://example.test/ignored")).toEqual({
      "阻尼系数 D": "18",
      "恢复时间": "0.21s",
      THD: "1.8%",
    });

    const comparison = buildRunComparison([
      {
        id: "run-1",
        title: "Case 1 (Base)",
        status: "completed",
        runAt: "2026-12-01",
        errorMetric: 2.4,
        parameters: "D: 12\nJ: 0.8",
        resultSummary: "THD: 2.6%\n恢复时间: 0.35s",
      },
      {
        id: "run-2",
        title: "Case 2 (Tuned)",
        status: "completed",
        runAt: "2026-12-02",
        errorMetric: 0.9,
        parameters: "D: 20\nJ: 0.8",
        resultSummary: "THD: 1.4%\n恢复时间: 0.18s",
      },
    ]);

    expect(comparison.paramKeys).toEqual(["D", "J"]);
    expect(comparison.changedParamKeys).toEqual(["D"]);
    expect(comparison.metricKeys).toEqual(["THD", "恢复时间"]);
    expect(comparison.changedMetricKeys).toEqual(["THD", "恢复时间"]);
    expect(comparison.bestErrorRunIds).toEqual(["run-2"]);
  });
});
