import { NextRequest } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { buildLiteratureDuplicateIndex, matchLiteratureDuplicate } from "@/lib/bibtex";
import { sqlite } from "@/lib/db";
import { fromDatabase } from "@/lib/records";
import { saveRevision } from "@/lib/revisions";
import { buildRecordSearchBody, updateSearchIndex } from "@/lib/search";
import { requireApiSession } from "@/lib/security";
import { jsonError, normalizeDoi, normalizeTitle, nowIso } from "@/lib/utils";

const itemSchema = z.object({
  title: z.string().min(1).max(500),
  authors: z.string().max(5000).optional().default(""),
  venue: z.string().max(500).optional().default(""),
  venueType: z.enum(["journal", "conference", "preprint", "book", "thesis", "other"]).optional().default("journal"),
  year: z.number().int().nullable(),
  doi: z.string().nullable(),
  url: z.string().max(2000).optional().default(""),
  abstract: z.string().max(30000).optional().default(""),
  keywords: z.string().max(5000).optional().default(""),
  raw: z.string().max(100000).optional().default(""),
});
const schema = z.object({
  items: z.array(itemSchema).min(1).max(2000),
  duplicateStrategy: z.enum(["skip", "merge"]).default("skip"),
});

export async function POST(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("导入内容无效", 400, "VALIDATION_ERROR");

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const index = buildLiteratureDuplicateIndex();

  sqlite.transaction(() => {
    for (const item of parsed.data.items) {
      const doi = normalizeDoi(item.doi);
      const { duplicateId } = matchLiteratureDuplicate(index, { doi, title: item.title, year: item.year });
      const now = nowIso();
      if (duplicateId && parsed.data.duplicateStrategy === "skip") {
        skipped += 1;
        continue;
      }
      if (duplicateId) {
        const existing = sqlite.prepare("SELECT * FROM literature_items WHERE id = ?").get(duplicateId) as Record<string, unknown>;
        saveRevision("literature", duplicateId, fromDatabase("literature", existing), "user");
        const existingDoi = existing.doi ? String(existing.doi) : null;
        const doiOwner = doi ? index.byDoi.get(doi) : undefined;
        const safeDoi = doi && (!doiOwner || doiOwner.id === duplicateId) ? doi : existingDoi;
        const merged = {
          authors: item.authors || (existing.authors ? String(existing.authors) : null),
          venue: item.venue || (existing.venue ? String(existing.venue) : null),
          venueType: item.venueType || (existing.venue_type ? String(existing.venue_type) : "journal"),
          year: item.year ?? (existing.year != null ? Number(existing.year) : null),
          doi: safeDoi,
          url: item.url || (existing.url ? String(existing.url) : null),
          abstract: item.abstract || (existing.abstract ? String(existing.abstract) : null),
          keywords: item.keywords || (existing.keywords ? String(existing.keywords) : null),
          bibtex: item.raw || (existing.bibtex ? String(existing.bibtex) : null),
        };
        sqlite.prepare(
          "UPDATE literature_items SET authors=?, venue=?, venue_type=?, year=?, doi=?, url=?, abstract=?, keywords=?, bibtex=?, archived_at=NULL, updated_at=? WHERE id=?",
        ).run(merged.authors, merged.venue, merged.venueType, merged.year, merged.doi, merged.url, merged.abstract, merged.keywords, merged.bibtex, now, duplicateId);
        const updatedRow = sqlite.prepare("SELECT * FROM literature_items WHERE id = ?").get(duplicateId) as Record<string, unknown>;
        updateSearchIndex(
          "literature",
          duplicateId,
          String(existing.title),
          buildRecordSearchBody(fromDatabase("literature", updatedRow)),
        );
        if (merged.doi) index.byDoi.set(merged.doi, { id: duplicateId, archivedAt: null });
        updated += 1;
      } else {
        const id = crypto.randomUUID();
        sqlite.prepare(
          "INSERT INTO literature_items (id,title,authors,venue,venue_type,status,year,doi,url,abstract,keywords,bibtex,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ).run(id, item.title, item.authors || null, item.venue || null, item.venueType, "unread", item.year, doi, item.url || null, item.abstract || null, item.keywords || null, item.raw || null, now, now);
        const insertedRow = sqlite.prepare("SELECT * FROM literature_items WHERE id = ?").get(id) as Record<string, unknown>;
        updateSearchIndex("literature", id, item.title, buildRecordSearchBody(fromDatabase("literature", insertedRow)));
        const info = { id, archivedAt: null };
        if (doi) index.byDoi.set(doi, info);
        index.byTitleYear.set(`${normalizeTitle(item.title)}:${item.year ?? ""}`, info);
        created += 1;
      }
    }
  })();

  logActivity("import", `BibTeX 导入文献完成：新增 ${created}，更新 ${updated}，跳过 ${skipped}`, "literature");
  return Response.json({ created, updated, skipped });
}
