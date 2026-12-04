import { sqlite } from "@/lib/db";
import { searchIndexHits, splitTermSegments, type SearchHit } from "@/lib/search";
import { escapeLike } from "@/lib/utils";

export type WorkspaceSearchItem = SearchHit;

export function searchWorkspace(query: string, limit = 20): WorkspaceSearchItem[] {
  const q = query.trim();
  if (q.length < 2) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const terms = q.split(/\s+/).filter(Boolean);
  const indexed = searchIndexHits(q, safeLimit);

  const like = `%${escapeLike(q)}%`;
  const inboxRows = sqlite.prepare(`SELECT 'inbox' AS entityType, id AS entityId, title, substr(COALESCE(body,'') || ' ' || COALESCE(source_url,''), 1, 300) AS snippet
    FROM inbox_items WHERE archived_at IS NULL AND (title LIKE ? ESCAPE '\\' OR COALESCE(body,'') LIKE ? ESCAPE '\\' OR COALESCE(source_url,'') LIKE ? ESCAPE '\\')
    ORDER BY updated_at DESC LIMIT ?`).all(like, like, like, safeLimit) as { entityType: string; entityId: string; title: string; snippet: string }[];

  const reviewRows = sqlite.prepare(`SELECT 'reviews' AS entityType, id AS entityId,
    '周复盘 ' || period_start || ' — ' || period_end AS title,
    substr(COALESCE(reflection,'') || ' ' || COALESCE(next_focus,''), 1, 300) AS snippet
    FROM weekly_reviews WHERE COALESCE(reflection,'') LIKE ? ESCAPE '\\' OR COALESCE(next_focus,'') LIKE ? ESCAPE '\\'
    ORDER BY updated_at DESC LIMIT ?`).all(like, like, safeLimit) as { entityType: string; entityId: string; title: string; snippet: string }[];

  const extras: WorkspaceSearchItem[] = [...inboxRows, ...reviewRows].map((row) => ({
    ...row,
    segments: splitTermSegments(row.snippet, terms),
  }));

  const seen = new Set<string>();
  const merged: WorkspaceSearchItem[] = [];
  for (const item of [...indexed, ...extras]) {
    const key = `${item.entityType}:${item.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= safeLimit) break;
  }
  return merged;
}
