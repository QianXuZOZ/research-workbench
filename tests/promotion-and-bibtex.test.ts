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
