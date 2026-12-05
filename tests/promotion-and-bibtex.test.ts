import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-promo-bib-"));
process.env.DATABASE_PATH = path.join(tempDir, "workbench.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.EXPORT_DIR = path.join(tempDir, "exports");

afterAll(async () => {
  const { sqlite } = await import("@/lib/db");
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("promotion date filtering and BibTeX improvements", () => {
  it("counts in-progress and completed items accurately within promotion cycle windows", async () => {
    const { sqlite } = await import("@/lib/db");
    const { createRecord } = await import("@/lib/services/records");
    const { getPromotionOverview } = await import("@/lib/promotion");

    const projectActive = createRecord("projects", { title: "在研直流微网项目", status: "active", startDate: "2026-03-01" });
    createRecord("papers", { title: "已投稿期刊论文", status: "submitted", submittedAt: "2026-05-10" });
    createRecord("papers", { title: "已发表期刊论文", status: "published", publishedAt: "2026-06-15" });
    createRecord("patents", { title: "已申请发明专利", status: "filed", filedAt: "2026-04-20" });

    const cycleId = crypto.randomUUID();
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO promotion_cycles (id,title,status,starts_at,due_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run(cycleId, "2026 年度评估", "active", "2026-01-01", "2026-12-31", now, now);

    const activeProjMetricId = crypto.randomUUID();
    const submittedPaperMetricId = crypto.randomUUID();
    const filedPatentMetricId = crypto.randomUUID();
    sqlite.prepare("INSERT INTO promotion_metrics (id,cycle_id,category,name,metric_type,source_type,source_filter,target_value,weight,required,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(activeProjMetricId, cycleId, "项目", "在研项目", "count", "projects", JSON.stringify({ status: "active" }), 1, 1, 1, now, now);
    sqlite.prepare("INSERT INTO promotion_metrics (id,cycle_id,category,name,metric_type,source_type,source_filter,target_value,weight,required,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(submittedPaperMetricId, cycleId, "论文", "在审论文", "count", "papers", JSON.stringify({ status: "submitted" }), 1, 1, 0, now, now);
    sqlite.prepare("INSERT INTO promotion_metrics (id,cycle_id,category,name,metric_type,source_type,source_filter,target_value,weight,required,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(filedPatentMetricId, cycleId, "专利", "受理专利", "count", "patents", JSON.stringify({ status: "filed" }), 1, 1, 0, now, now);

    const evId = crypto.randomUUID();
    sqlite.prepare("INSERT INTO promotion_evidence_links (id,metric_id,entity_type,entity_id,note,created_at) VALUES (?,?,?,?,?,?)")
      .run(evId, activeProjMetricId, "projects", projectActive.id, "立项批文", now);

    const overview = getPromotionOverview();
    const metrics = overview[0].metrics;
    expect(metrics.find((m) => m.id === activeProjMetricId)?.current).toBe(1);
    expect(metrics.find((m) => m.id === submittedPaperMetricId)?.current).toBe(1);
    expect(metrics.find((m) => m.id === filedPatentMetricId)?.current).toBe(1);

    const manualEv = (metrics.find((m) => m.id === activeProjMetricId)?.manualEvidence ?? []) as { id: string; title: string }[];
    expect(manualEv[0]?.id).toBe(evId);
    expect(manualEv[0]?.title).toBe("在研直流微网项目");
  });

  it("defaults empty or legacy source_filter to completed outcomes and supports multi-status, all, and Chinese filters", async () => {
    const { sqlite } = await import("@/lib/db");
    const { createRecord } = await import("@/lib/services/records");
    const { getPromotionOverview } = await import("@/lib/promotion");
    const { getDashboardData } = await import("@/lib/dashboard-data");

    const nowDate = new Date().toISOString().slice(0, 10);
    const currentYear = Number(nowDate.slice(0, 4));
    const cycleStart = `${currentYear}-01-01`;
    const cycleDue = `${currentYear}-12-31`;

    // Clear prior papers/patents from earlier test in this file
    sqlite.prepare("DELETE FROM promotion_evidence_links").run();
    sqlite.prepare("DELETE FROM promotion_metrics").run();
    sqlite.prepare("DELETE FROM promotion_cycles").run();
    sqlite.prepare("DELETE FROM papers").run();
    sqlite.prepare("DELETE FROM patents").run();
    sqlite.prepare("DELETE FROM projects").run();
    sqlite.prepare("DELETE FROM growth_items").run();

    // 3 in-progress papers + 1 rejected paper (plus a drafting paper that mistakenly has publishedAt)
    createRecord("papers", { title: "选题阶段论文", status: "idea", year: currentYear });
    createRecord("papers", { title: "撰写阶段论文", status: "drafting", year: currentYear, publishedAt: nowDate });
    createRecord("papers", { title: "在审阶段论文", status: "submitted", submittedAt: nowDate });
    createRecord("papers", { title: "退稿论文", status: "rejected", year: currentYear });

    // 3 in-progress patents + 1 rejected patent
    createRecord("patents", { title: "交底中专利", status: "drafting" });
    createRecord("patents", { title: "已申请专利", status: "filed", filedAt: nowDate });
    createRecord("patents", { title: "实审中专利", status: "examining", filedAt: nowDate });
    createRecord("patents", { title: "驳回专利", status: "rejected" });

    // 1 active project + 1 active growth item
    createRecord("projects", { title: "在研项目A", status: "active", startDate: nowDate });
    createRecord("growth", { title: "进行中课程", status: "active", startedAt: nowDate });

    const cycleId = crypto.randomUUID();
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO promotion_cycles (id,title,status,starts_at,due_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run(cycleId, `${currentYear}评副高`, "active", cycleStart, cycleDue, now, now);

    const paperDefaultNullId = crypto.randomUUID();
    const patentDefaultEmptyId = crypto.randomUUID();
    const projectDefaultNullId = crypto.randomUUID();
    const growthDefaultNullId = crypto.randomUUID();
    const paperMultiArrayId = crypto.randomUUID();
    const paperMultiStringId = crypto.randomUUID();
    const paperAllId = crypto.randomUUID();
    const paperChineseLabelId = crypto.randomUUID();
    const patentChineseLabelId = crypto.randomUUID();

    const insertMetric = sqlite.prepare(
      "INSERT INTO promotion_metrics (id,cycle_id,category,name,metric_type,source_type,source_filter,target_value,weight,required,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    );

    insertMetric.run(paperDefaultNullId, cycleId, "科研成果", "论文发表", "count", "papers", null, 2, 1, 1, now, now);
    insertMetric.run(patentDefaultEmptyId, cycleId, "科研成果", "专利授权", "count", "patents", JSON.stringify({}), 2, 1, 1, now, now);
    insertMetric.run(projectDefaultNullId, cycleId, "项目", "项目结项", "count", "projects", null, 1, 1, 0, now, now);
    insertMetric.run(growthDefaultNullId, cycleId, "成长", "成长完成", "count", "growth", null, 1, 1, 0, now, now);
    insertMetric.run(paperMultiArrayId, cycleId, "科研成果", "录用或发表(数组)", "count", "papers", JSON.stringify({ statuses: ["accepted", "published"] }), 2, 1, 0, now, now);
    insertMetric.run(paperMultiStringId, cycleId, "科研成果", "录用或发表(字符串)", "count", "papers", JSON.stringify({ status: "accepted,published" }), 2, 1, 0, now, now);
    insertMetric.run(paperAllId, cycleId, "科研成果", "全部论文记录", "count", "papers", JSON.stringify({ status: "all" }), 4, 1, 0, now, now);
    insertMetric.run(paperChineseLabelId, cycleId, "科研成果", "中文标签已发表", "count", "papers", JSON.stringify({ status: "已发表" }), 1, 1, 0, now, now);
    insertMetric.run(patentChineseLabelId, cycleId, "科研成果", "中文标签已授权", "count", "patents", JSON.stringify({ status: "已授权" }), 1, 1, 0, now, now);

    let overview = getPromotionOverview();
    let metrics = overview[0].metrics;

    const pNull = metrics.find((m) => m.id === paperDefaultNullId)!;
    expect(pNull.current).toBe(0);
    expect(pNull.met).toBe(false);
    expect(pNull.ratio).toBe(0);
    expect(pNull.filterLabel).toBe("已发表");
    expect(pNull.inProgressCount).toBe(3);

    const patEmpty = metrics.find((m) => m.id === patentDefaultEmptyId)!;
    expect(patEmpty.current).toBe(0);
    expect(patEmpty.filterLabel).toBe("已授权");
    expect(patEmpty.inProgressCount).toBe(3);

    expect(metrics.find((m) => m.id === projectDefaultNullId)?.current).toBe(0);
    expect(metrics.find((m) => m.id === projectDefaultNullId)?.inProgressCount).toBe(1);
    expect(metrics.find((m) => m.id === growthDefaultNullId)?.current).toBe(0);
    expect(metrics.find((m) => m.id === growthDefaultNullId)?.inProgressCount).toBe(1);

    const pAll = metrics.find((m) => m.id === paperAllId)!;
    expect(pAll.current).toBe(4);
    expect(pAll.filterLabel).toBe("全部状态");
    expect(pAll.inProgressCount).toBe(0);

    // Dashboard annual outputs must not count drafting paper even when publishedAt is populated
    const dashBefore = getDashboardData();
    expect(dashBefore.outputs.papers).toBe(0);

    // Now add an accepted paper, a published paper, and a granted patent
    createRecord("papers", { title: "已录用论文", status: "accepted", acceptedAt: nowDate });
    createRecord("papers", { title: "已发表论文", status: "published", publishedAt: nowDate, year: currentYear });
    createRecord("patents", { title: "已授权专利", status: "granted", grantedAt: nowDate });

    overview = getPromotionOverview();
    metrics = overview[0].metrics;

    const pNullAfter = metrics.find((m) => m.id === paperDefaultNullId)!;
    expect(pNullAfter.current).toBe(1);
    expect(pNullAfter.evidence).toHaveLength(1);
    expect(pNullAfter.evidence[0]?.status).toBe("published");
    expect(pNullAfter.inProgressCount).toBe(4); // idea + drafting + submitted + accepted

    const patAfter = metrics.find((m) => m.id === patentDefaultEmptyId)!;
    expect(patAfter.current).toBe(1);
    expect(patAfter.inProgressCount).toBe(3);

    const multiArr = metrics.find((m) => m.id === paperMultiArrayId)!;
    expect(multiArr.current).toBe(2);
    expect(multiArr.filterLabel).toBe("已录用 / 已发表");
    expect(multiArr.inProgressCount).toBe(3); // idea + drafting + submitted

    const multiStr = metrics.find((m) => m.id === paperMultiStringId)!;
    expect(multiStr.current).toBe(2);
    expect(multiStr.filterLabel).toBe("已录用 / 已发表");
    expect(multiStr.inProgressCount).toBe(3);

    expect(metrics.find((m) => m.id === paperChineseLabelId)?.current).toBe(1);
    expect(metrics.find((m) => m.id === patentChineseLabelId)?.current).toBe(1);

    const dashAfter = getDashboardData();
    expect(dashAfter.outputs.papers).toBe(1);
    expect(dashAfter.outputs.patents).toBe(1);
  });

  it("parses BibTeX with quotes inside braces, venueType/url, and detects duplicates including archived entries", async () => {
    const { parseBibtex, findLiteratureDuplicates } = await import("@/lib/bibtex");
    const { createRecord, archiveRecord } = await import("@/lib/services/records");

    const source = `
      @comment{ignored comment}
      @string{ieee = "IEEE"}
      @inproceedings{conf2026,
        title={Fault "Ride-Through" Control of {GFM}},
        author={Wang, Lei and Chen, Min},
        booktitle={IEEE PES General Meeting},
        year={2026},
        url={https://example.test/paper1},
        doi={10.1109/PESGM.2026.99}
      }
      @article{art2026,
        title={Archived Reference Study},
        author={Liu, Yang},
        journal={Automation of Electric Power Systems},
        year={2025}
      }
    `;
    const entries = parseBibtex(source);
    expect(entries).toHaveLength(2);
    expect(entries[0].venueType).toBe("conference");
    expect(entries[0].url).toBe("https://example.test/paper1");
    expect(entries[1].venueType).toBe("journal");

    const archivedLit = createRecord("literature", { title: "Archived Reference Study", year: 2025 });
    archiveRecord("literature", archivedLit.id as string, true);

    const preview = findLiteratureDuplicates(entries);
    expect(preview[0].duplicateId).toBeNull();
    expect(preview[1].duplicateId).toBe(archivedLit.id);
    expect(preview[1].duplicateArchived).toBe(true);
  });
});
