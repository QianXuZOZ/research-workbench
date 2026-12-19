import path from "node:path";
import { z } from "zod";

export class ServiceError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = "BAD_REQUEST",
    public fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export const nowIso = () => new Date().toISOString();

export function clamp(value: number, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value));
}

export function normalizeDoi(value?: string | null) {
  if (!value) return null;
  return value.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").replace(/^doi:\s*/, "") || null;
}

export function normalizeTitle(value: string) {
  return value.toLowerCase().normalize("NFKC").replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function safeFilename(value: string) {
  return value.normalize("NFKC").replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").replace(/\.+$/g, "").slice(0, 180) || "file";
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function isValidTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function parseBoundedInt(value: string | null | undefined, fallback: number, min: number, max: number) {
  if (value == null || value.trim() === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveSafePath(baseDir: string, filename: string): string | null {
  if (!filename || filename === "." || filename === ".." || filename.includes("/") || filename.includes("\\") || filename.includes("\0")) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, filename);
  if (!resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)) return null;
  return resolvedTarget;
}

export function jsonError(message: string, status = 400, code = "BAD_REQUEST", fields?: Record<string, string>) {
  return Response.json({ error: { code, message, fields } }, { status });
}

export function calendarDateInTimeZone(date = new Date(), timeZone = process.env.APP_TIMEZONE ?? "Asia/Hong_Kong") {
  const safeZone = isValidTimeZone(timeZone) ? timeZone : "Asia/Hong_Kong";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

export function normalizeCalendarDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") return "__INVALID_DATE__";
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (!isValidCalendarYmd(year, month, day)) return "__INVALID_DATE__";
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}/.exec(trimmed);
  if (isoPrefix) {
    const year = Number(isoPrefix[1]);
    const month = Number(isoPrefix[2]);
    const day = Number(isoPrefix[3]);
    if (!isValidCalendarYmd(year, month, day)) return "__INVALID_DATE__";
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return "__INVALID_DATE__";
    if (/Z$/i.test(trimmed)) return parsed.toISOString().slice(0, 10);
    return calendarDateInTimeZone(parsed);
  }

  return "__INVALID_DATE__";
}

export const optionalDateSchema = z.preprocess(
  (val) => {
    if (val === null || val === undefined || val === "") return null;
    return normalizeCalendarDate(val);
  },
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "请输入有效的日期（YYYY-MM-DD）").nullable().optional(),
);
