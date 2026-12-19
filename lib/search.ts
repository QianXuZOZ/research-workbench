import { sqlite } from "@/lib/db";
import { fromDatabase, recordTables, recordTypes } from "@/lib/records";
import { escapeLike } from "@/lib/utils";

export type SearchSegment = { text: string; highlight: boolean };
export type SearchHit = { entityType: string; entityId: string; title: string; snippet: string; segments: SearchSegment[] };

const SENTINEL_START = "\u0002";
const SENTINEL_END = "\u0003";
const IGNORED_SEARCH_KEYS = new Set(["id", "title", "createdAt", "updatedAt", "archivedAt"]);

export function cleanSearchText(value: string) {
  return value.replaceAll(SENTINEL_START, "").replaceAll(SENTINEL_END, "");
}

export function buildRecordSearchBody(data: Record<string, unknown>): string {
  return Object.entries(data)
    .filter(([key, value]) => !IGNORED_SEARCH_KEYS.has(key) && typeof value === "string" && value.trim().length > 0)
    .map(([, value]) => String(value))
    .join(" ");
}

export function extractMatchCenteredSnippet(body: string, terms: string[], windowChars = 220, title = ""): string {
  const clean = body.trim();
  if (!clean) return "";
  if (clean.length <= windowChars) return clean;
  const lowerBody = clean.toLowerCase();
  const lowerTitle = title.toLowerCase();
  const nonTitleTerms = terms.filter((t) => !lowerTitle.includes(t.toLowerCase()));
  const targetTerms = nonTitleTerms.length > 0 ? nonTitleTerms : terms;

  let earliest = -1;
  for (const term of targetTerms) {
    const idx = lowerBody.indexOf(term.toLowerCase());
    if (idx >= 0 && (earliest < 0 || idx < earliest)) {
      earliest = idx;
    }
  }
  if (earliest < 0 && targetTerms !== terms) {
    for (const term of terms) {
      const idx = lowerBody.indexOf(term.toLowerCase());
      if (idx >= 0 && (earliest < 0 || idx < earliest)) {
        earliest = idx;
      }
    }
  }
  if (earliest < 0) return `${clean.slice(0, windowChars)}…`;
  const start = Math.max(0, earliest - 60);
  const end = Math.min(clean.length, start + windowChars);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export function updateSearchIndex(entityType: string, entityId: string, title: string, body: string) {
  const remove = sqlite.prepare("DELETE FROM search_index WHERE entity_type = ? AND entity_id = ?");
  const insert = sqlite.prepare("INSERT INTO search_index (entity_type, entity_id, title, body) VALUES (?, ?, ?, ?)");
  const safeTitle = cleanSearchText(title);
  const safeBody = cleanSearchText(body);
  sqlite.transaction(() => {
    remove.run(entityType, entityId);
    insert.run(entityType, entityId, safeTitle, safeBody);
  })();
}

export function deleteSearchIndex(entityType: string, entityId: string) {
  sqlite.prepare("DELETE FROM search_index WHERE entity_type = ? AND entity_id = ?").run(entityType, entityId);
}

export function splitTermSegments(text: string, terms: string[]): SearchSegment[] {
  if (!text) return [];
  if (!terms.length) return [{ text, highlight: false }];
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(pattern).filter((part) => part.length > 0);
  const lowerTerms = new Set(terms.map((t) => t.toLowerCase()));
  return parts.map((part) => ({ text: part, highlight: lowerTerms.has(part.toLowerCase()) }));
}

function parseSentinelSegments(rawSnippet: string): { snippet: string; segments: SearchSegment[] } {
  const segments: SearchSegment[] = [];
  let cursor = 0;
  while (cursor < rawSnippet.length) {
    const start = rawSnippet.indexOf(SENTINEL_START, cursor);
    if (start < 0) {
      const tail = cleanSearchText(rawSnippet.slice(cursor));
      if (tail) segments.push({ text: tail, highlight: false });
      break;
    }
    if (start > cursor) {
      segments.push({ text: cleanSearchText(rawSnippet.slice(cursor, start)), highlight: false });
    }
    const end = rawSnippet.indexOf(SENTINEL_END, start + 1);
    if (end < 0) {
      segments.push({ text: cleanSearchText(rawSnippet.slice(start + 1)), highlight: true });
      break;
    }
    const matchText = cleanSearchText(rawSnippet.slice(start + 1, end));
    if (matchText) segments.push({ text: matchText, highlight: true });
    cursor = end + 1;
  }
  const snippet = segments.map((s) => s.text).join("");
  return { snippet, segments: segments.length ? segments : (snippet ? [{ text: snippet, highlight: false }] : []) };
}

export function searchIndexHits(rawQuery: string, limit = 20): SearchHit[] {
  const query = rawQuery.trim();
  if (query.length < 2) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const terms = query.split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hasShortTerm = terms.some((term) => Array.from(term).length < 3);

  if (hasShortTerm) {
    const clause = terms.map(() => "(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')").join(" AND ");
    const params = terms.flatMap((term) => {
      const pattern = `%${escapeLike(term)}%`;
      return [pattern, pattern];
    });
    const rows = sqlite.prepare(
      `SELECT entity_type AS entityType, entity_id AS entityId, title, body FROM search_index WHERE ${clause} LIMIT ?`,
    ).all(...params, safeLimit) as { entityType: string; entityId: string; title: string; body: string }[];
    return rows.map((row) => {
      const snippet = extractMatchCenteredSnippet(row.body ?? "", terms, 220, row.title ?? "");
      return {
        entityType: row.entityType,
        entityId: row.entityId,
        title: row.title,
        snippet,
        segments: splitTermSegments(snippet, terms),
      };
    });
  }

  const ftsQuery = terms.map((term) => `"${term.replaceAll('"', '""')}"*`).join(" AND ");
  const rows = sqlite.prepare(
    `SELECT entity_type AS entityType, entity_id AS entityId, title, body FROM search_index WHERE search_index MATCH ? LIMIT ?`,
  ).all(ftsQuery, safeLimit) as { entityType: string; entityId: string; title: string; body: string }[];

  return rows.map((row) => {
    const snippet = extractMatchCenteredSnippet(row.body ?? "", terms, 220, row.title ?? "");
    return {
      entityType: row.entityType,
      entityId: row.entityId,
      title: row.title,
      snippet,
      segments: splitTermSegments(snippet, terms),
    };
  });
}

export function rebuildSearchIndex() {
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM search_index").run();
    const insert = sqlite.prepare("INSERT INTO search_index (entity_type, entity_id, title, body) VALUES (?, ?, ?, ?)");
    for (const type of recordTypes) {
      const rows = sqlite.prepare(`SELECT * FROM ${recordTables[type]} WHERE archived_at IS NULL`).all() as Record<string, unknown>[];
      for (const row of rows) {
        const camel = fromDatabase(type, row);
        const body = buildRecordSearchBody(camel);
        insert.run(type, String(row.id), cleanSearchText(String(row.title ?? "")), cleanSearchText(body));
      }
    }
    const taskRows = sqlite.prepare("SELECT id, title, notes FROM tasks WHERE archived_at IS NULL").all() as Record<string, unknown>[];
    for (const row of taskRows) {
      insert.run("tasks", String(row.id), cleanSearchText(String(row.title ?? "")), cleanSearchText(String(row.notes ?? "")));
    }
    const topicRows = sqlite.prepare(
      "SELECT id, title, summary, background, target_venue, keywords, notes FROM research_topics WHERE archived_at IS NULL",
    ).all() as Record<string, unknown>[];
    for (const row of topicRows) {
      const body = ["summary", "background", "target_venue", "keywords", "notes"]
        .map((field) => String(row[field] ?? ""))
        .filter(Boolean)
        .join(" ");
      insert.run("topics", String(row.id), cleanSearchText(String(row.title ?? "")), cleanSearchText(body));
    }
    const stepRows = sqlite.prepare(
      `SELECT s.id, s.title, s.goal, s.plan, s.success_criteria, s.result, s.feasibility_reason, s.evidence
       FROM research_steps s
       INNER JOIN research_topics t ON t.id = s.topic_id
       WHERE t.archived_at IS NULL`,
    ).all() as Record<string, unknown>[];
    for (const row of stepRows) {
      const body = ["goal", "plan", "success_criteria", "result", "feasibility_reason", "evidence"]
        .map((field) => String(row[field] ?? ""))
        .filter(Boolean)
        .join(" ");
      insert.run("steps", String(row.id), cleanSearchText(String(row.title ?? "")), cleanSearchText(body));
    }
  })();
}
