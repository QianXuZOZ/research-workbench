"use client";

export function csrfToken() {
  return document.querySelector<HTMLElement>("[data-csrf]")?.dataset.csrf ?? "";
}

export function appTimeZone() {
  if (typeof document === "undefined") return "Asia/Hong_Kong";
  return document.querySelector<HTMLElement>("[data-timezone]")?.dataset.timezone ?? "Asia/Hong_Kong";
}

function safeFormat(date: Date, options: Intl.DateTimeFormatOptions, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("zh-CN", { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat("zh-CN", { ...options, timeZone: "Asia/Hong_Kong" }).format(date);
  }
}

export async function apiFetch<T = unknown>(input: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (!(["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase()))) headers.set("x-csrf-token", csrfToken());
  const response = await fetch(input, { ...init, headers, cache: "no-store" });
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) {
    const message = typeof payload === "object" && payload && "error" in payload ? String((payload as { error: { message?: string } }).error?.message ?? "请求失败") : "请求失败";
    throw new Error(message);
  }
  return payload as T;
}

export function formatDate(value?: string | null, withTime = false) {
  if (!value) return "—";
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const date = new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 12, 0, 0));
    return safeFormat(date, { year: "numeric", month: "short", day: "numeric" }, "UTC");
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return safeFormat(
    date,
    { year: "numeric", month: "short", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) },
    appTimeZone(),
  );
}

export function todayInAppTimeZone(): string {
  const tz = appTimeZone();
  const format = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const map = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    return `${map.year}-${map.month}-${map.day}`;
  };
  try {
    return format(tz);
  } catch {
    return format("Asia/Hong_Kong");
  }
}

export function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}
