import { getAppTimeZone } from "@/lib/app-settings";
import { sqlite } from "@/lib/db";
import { enrichTaskRow } from "@/lib/services/tasks";
import { calendarDateInTimeZone } from "@/lib/utils";

export type TaskItem = Record<string, unknown> & {
  id: string;
  title: string;
  kind?: string;
  status: string;
  priority: string;
  due_at?: string | null;
  progress?: number;
  entity_type?: string | null;
  entity_id?: string | null;
  notes?: string | null;
  entityTitle?: string | null;
};

export function listTaskItems(options: {
  status?: string | null;
  filter?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  from?: string | null;
  to?: string | null;
  dueBefore?: string | null;
  archived?: boolean;
  limit?: number;
} = {}) {
  const where = [options.archived ? "archived_at IS NOT NULL" : "archived_at IS NULL"];
  const values: unknown[] = [];
  if (options.status) { where.push("status = ?"); values.push(options.status); }
  if (options.filter === "overdue") {
    const today = calendarDateInTimeZone(new Date(), getAppTimeZone());
    where.push("status != 'done' AND due_at IS NOT NULL AND due_at < ?");
    values.push(today);
  }
  if (options.entityType) { where.push("entity_type = ?"); values.push(options.entityType); }
  if (options.entityId) { where.push("entity_id = ?"); values.push(options.entityId); }
  if (options.from) { where.push("due_at >= ?"); values.push(options.from); }
  if (options.to) { where.push("due_at <= ?"); values.push(options.to); }
  if (options.dueBefore) { where.push("due_at IS NOT NULL AND due_at <= ?"); values.push(options.dueBefore); }
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 200)));
  values.push(limit);

  const rows = sqlite.prepare(
    `SELECT * FROM tasks WHERE ${where.join(" AND ")}
     ORDER BY
       CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
       CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END ASC,
       due_at IS NULL ASC,
       due_at ASC,
       updated_at DESC
     LIMIT ?`,
  ).all(...values) as Record<string, unknown>[];

  return rows.map(enrichTaskRow) as TaskItem[];
}
