import { sqlite } from "@/lib/db";
import { escapeLike } from "@/lib/utils";

export type SearchSegment = { text: string; highlight: boolean };
export type SearchHit = { entityType: string; entityId: string; title: string; snippet: string; segments: SearchSegment[] };

const SENTINEL_START = "\u0002";
const SENTINEL_END = "\u0003";

export function cleanSearchText(value: string) {
  return value.replaceAll(SENTINEL_START, "").replaceAll(SENTINEL_END, "");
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
    const escaped = `%${escapeLike(query)}%`;
    const rows = sqlite.prepare(
      "SELECT entity_type AS entityType, entity_id AS entityId, title, substr(body, 1, 220) AS snippet FROM search_index WHERE title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' LIMIT ?",
    ).all(escaped, escaped, safeLimit) as { entityType: string; entityId: string; title: string; snippet: string }[];
    return rows.map((row) => ({
      entityType: row.entityType,
      entityId: row.entityId,
      title: row.title,
      snippet: row.snippet,
      segments: splitTermSegments(row.snippet, terms),
    }));
  }

  const ftsQuery = terms.map((term) => `"${term.replaceAll('"', '""')}"*`).join(" AND ");
  const rows = sqlite.prepare(
    `SELECT entity_type AS entityType, entity_id AS entityId, title, snippet(search_index, 3, ?, ?, '…', 48) AS rawSnippet FROM search_index WHERE search_index MATCH ? LIMIT ?`,
  ).all(SENTINEL_START, SENTINEL_END, ftsQuery, safeLimit) as { entityType: string; entityId: string; title: string; rawSnippet: string }[];

  return rows.map((row) => {
    const { snippet, segments } = parseSentinelSegments(row.rawSnippet ?? "");
    return {
      entityType: row.entityType,
      entityId: row.entityId,
      title: row.title,
      snippet,
      segments,
    };
  });
}

const searchableDefinitions = [
  ["projects", "projects", ["summary", "notes", "keywords"]],
  ["papers", "papers", ["abstract", "notes", "keywords"]],
  ["literature_items", "literature", ["abstract", "notes", "keywords"]],
  ["research_questions", "questions", ["context", "success_criteria", "notes", "keywords"]],
  ["hypotheses", "hypotheses", ["rationale", "prediction", "notes", "keywords"]],
  ["experiments", "experiments", ["method", "platform", "variables", "notes", "keywords"]],
  ["experiment_runs", "runs", ["parameters", "result_summary", "notes", "keywords"]],
  ["findings", "findings", ["claim", "evidence", "notes", "keywords"]],
  ["artifacts", "artifacts", ["location", "notes", "keywords"]],
  ["patents", "patents", ["abstract", "notes", "keywords"]],
  ["growth_items", "growth", ["evidence", "notes", "keywords"]],
  ["tasks", "tasks", ["notes"]],
  ["research_topics", "topics", ["summary", "background", "target_venue", "keywords", "notes"]],
] as const;

export function rebuildSearchIndex() {
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM search_index").run();
    const insert = sqlite.prepare("INSERT INTO search_index (entity_type, entity_id, title, body) VALUES (?, ?, ?, ?)");
    for (const [table, type, fields] of searchableDefinitions) {
      const rows = sqlite.prepare(`SELECT * FROM ${table} WHERE archived_at IS NULL`).all() as Record<string, unknown>[];
      for (const row of rows) {
        const body = fields.map((field) => String(row[field] ?? "")).filter(Boolean).join(" ");
        insert.run(type, String(row.id), cleanSearchText(String(row.title ?? "")), cleanSearchText(body));
      }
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
