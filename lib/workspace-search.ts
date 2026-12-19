import { sqlite } from "@/lib/db";
import { extractMatchCenteredSnippet, searchIndexHits, splitTermSegments, type SearchHit } from "@/lib/search";
import { escapeLike } from "@/lib/utils";

export type WorkspaceSearchItem = SearchHit;

export function searchWorkspace(query: string, limit = 20): WorkspaceSearchItem[] {
  const q = query.trim();
  if (q.length < 2) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const terms = q.split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const indexed = searchIndexHits(q, safeLimit);

  const inboxClause = terms
    .map(() => "(title LIKE ? ESCAPE '\\' OR COALESCE(body,'') LIKE ? ESCAPE '\\' OR COALESCE(source_url,'') LIKE ? ESCAPE '\\')")
    .join(" AND ");
  const inboxParams = terms.flatMap((t) => {
    const p = `%${escapeLike(t)}%`;
    return [p, p, p];
  });
  const inboxRows = sqlite.prepare(`SELECT 'inbox' AS entityType, id AS entityId, title,
    COALESCE(body,'') || ' ' || COALESCE(source_url,'') AS fullBody
    FROM inbox_items WHERE archived_at IS NULL AND ${inboxClause}
    ORDER BY updated_at DESC LIMIT ?`).all(...inboxParams, safeLimit) as { entityType: string; entityId: string; title: string; fullBody: string }[];

  const reviewClause = terms
    .map(() => "(COALESCE(reflection,'') LIKE ? ESCAPE '\\' OR COALESCE(next_focus,'') LIKE ? ESCAPE '\\')")
    .join(" AND ");
  const reviewParams = terms.flatMap((t) => {
    const p = `%${escapeLike(t)}%`;
    return [p, p];
  });
  const reviewRows = sqlite.prepare(`SELECT 'reviews' AS entityType, id AS entityId,
    '周复盘 ' || period_start || ' — ' || period_end AS title,
    COALESCE(reflection,'') || ' ' || COALESCE(next_focus,'') AS fullBody
    FROM weekly_reviews WHERE ${reviewClause}
    ORDER BY updated_at DESC LIMIT ?`).all(...reviewParams, safeLimit) as { entityType: string; entityId: string; title: string; fullBody: string }[];

  const extras: WorkspaceSearchItem[] = [...inboxRows, ...reviewRows].map((row) => {
    const snippet = extractMatchCenteredSnippet(row.fullBody ?? "", terms, 240);
    return {
      entityType: row.entityType,
      entityId: row.entityId,
      title: row.title,
      snippet,
      segments: splitTermSegments(snippet, terms),
    };
  });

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
