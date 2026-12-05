import { sqlite } from "@/lib/db";

export type CalendarEvent = {
  uid: string;
  title: string;
  date: string; // YYYY-MM-DD
  description?: string;
  category?: string;
};

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const maxBytes = chunks.length === 0 ? 75 : 74;
    if (currentBytes + chBytes > maxBytes) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) chunks.push(current);
  return chunks.join("\r\n ");
}

function addOneDay(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function formatUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function buildCalendarIcs(events: CalendarEvent[], calName = "科研工作台日程", now = new Date()): string {
  const dtstamp = formatUtcStamp(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ResearchWorkbench//Calendar//ZH",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
  ];

  for (const ev of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) continue;
    const startCompact = ev.date.replace(/-/g, "");
    const endCompact = addOneDay(ev.date);
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${ev.uid}@research-workbench.local`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
    lines.push(`DTEND;VALUE=DATE:${endCompact}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    if (ev.category) lines.push(`CATEGORIES:${escapeIcsText(ev.category)}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

export function collectWorkbenchCalendarEvents(): CalendarEvent[] {
  const events: CalendarEvent[] = [];

  const tasks = sqlite.prepare(
    "SELECT id, title, priority, status, due_at, notes FROM tasks WHERE archived_at IS NULL AND status != 'done' AND due_at IS NOT NULL AND due_at != '' ORDER BY due_at LIMIT 500",
  ).all() as { id: string; title: string; priority: string; status: string; due_at: string; notes: string | null }[];
  for (const t of tasks) {
    events.push({
      uid: `task-${t.id}`,
      title: `[任务] ${t.title}`,
      date: t.due_at.slice(0, 10),
      description: t.notes ? t.notes.slice(0, 300) : `优先级: ${t.priority} / 状态: ${t.status}`,
      category: "任务",
    });
  }

  const projects = sqlite.prepare(
    "SELECT id, title, status, progress, end_date FROM projects WHERE archived_at IS NULL AND status IN ('planning','active','paused') AND end_date IS NOT NULL AND end_date != '' ORDER BY end_date LIMIT 200",
  ).all() as { id: string; title: string; status: string; progress: number; end_date: string }[];
  for (const p of projects) {
    events.push({
      uid: `project-${p.id}`,
      title: `[项目结题] ${p.title}`,
      date: p.end_date.slice(0, 10),
      description: `进度 ${p.progress ?? 0}%`,
      category: "项目",
    });
  }

  const patents = sqlite.prepare(
    "SELECT id, title, status, application_number, fee_due_at FROM patents WHERE archived_at IS NULL AND status NOT IN ('rejected','expired') AND fee_due_at IS NOT NULL AND fee_due_at != '' ORDER BY fee_due_at LIMIT 200",
  ).all() as { id: string; title: string; status: string; application_number: string | null; fee_due_at: string }[];
  for (const pt of patents) {
    events.push({
      uid: `patent-${pt.id}`,
      title: `[专利节点] ${pt.title}`,
      date: pt.fee_due_at.slice(0, 10),
      description: pt.application_number ? `申请号: ${pt.application_number}` : undefined,
      category: "专利",
    });
  }

  const cycles = sqlite.prepare(
    "SELECT id, title, target_role, due_at FROM promotion_cycles WHERE archived_at IS NULL AND status IN ('planning','active') AND due_at IS NOT NULL AND due_at != '' ORDER BY due_at LIMIT 50",
  ).all() as { id: string; title: string; target_role: string | null; due_at: string }[];
  for (const c of cycles) {
    events.push({
      uid: `promotion-${c.id}`,
      title: `[晋升截止] ${c.title}`,
      date: c.due_at.slice(0, 10),
      description: c.target_role ? `目标职级: ${c.target_role}` : undefined,
      category: "晋升",
    });
  }

  const growthItems = sqlite.prepare(
    "SELECT id, title, category, due_at FROM growth_items WHERE archived_at IS NULL AND status IN ('planned','active') AND due_at IS NOT NULL AND due_at != '' ORDER BY due_at LIMIT 200",
  ).all() as { id: string; title: string; category: string; due_at: string }[];
  for (const g of growthItems) {
    events.push({
      uid: `growth-${g.id}`,
      title: `[成长节点] ${g.title}`,
      date: g.due_at.slice(0, 10),
      category: "成长",
    });
  }

  return events;
}
