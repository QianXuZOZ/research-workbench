import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sqlite } from "@/lib/db";
import { isValidTimeZone, nowIso } from "@/lib/utils";

export const DEFAULT_WORKBENCH_NAME = "电研工作台";
export const SECRET_SETTING_KEYS = new Set(["calendarToken", "mcpPreviewSecret"]);

const envTimeZone = process.env.APP_TIMEZONE?.trim();

export const DEFAULT_SETTINGS = {
  workbenchName: DEFAULT_WORKBENCH_NAME,
  displayName: "研究者",
  institution: "",
  researchDirection: "电力系统",
  timezone: envTimeZone && isValidTimeZone(envTimeZone) ? envTimeZone : "Asia/Hong_Kong",
  themePreset: "paper-ink",
  themeMode: "system",
  themeOverrides: "{}",
};

export type AppSettings = typeof DEFAULT_SETTINGS;

export const settingsPatchSchema = z.object({
  workbenchName: z.string().trim().min(1, "工作台名称不能为空").max(80),
  displayName: z.string().trim().max(100),
  institution: z.string().trim().max(200),
  researchDirection: z.string().trim().max(200),
  timezone: z.string().trim().max(100).refine(isValidTimeZone, "无效的 IANA 时区"),
  themePreset: z.enum(["signal", "paper-ink", "codex", "github", "gruvbox", "catppuccin", "everforest", "linear", "notion", "one", "nord", "tokyo-night", "solarized"]),
  themeMode: z.enum(["light", "dark", "system"]),
  themeOverrides: z.string().max(3000),
}).partial().refine((value) => Object.keys(value).length > 0, "至少需要一个设置项");

export function getAppSettings(keys: string[]) {
  if (!keys.length) return {} as Record<string, string>;
  const placeholders = keys.map(() => "?").join(",");
  const rows = sqlite.prepare(`SELECT key,value FROM settings WHERE key IN (${placeholders})`).all(...keys) as { key: string; value: string }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.value])) as Record<string, string>;
}

export function getAppSetting(key: string, fallback = "") {
  const row = sqlite.prepare("SELECT value FROM settings WHERE key = ? LIMIT 1").get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

export function getWorkbenchName() {
  const value = getAppSetting("workbenchName", DEFAULT_WORKBENCH_NAME).trim();
  return value || DEFAULT_WORKBENCH_NAME;
}

export function getAllSettings(): AppSettings {
  const rows = sqlite.prepare("SELECT key,value FROM settings").all() as { key: string; value: string }[];
  const raw = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  for (const secretKey of SECRET_SETTING_KEYS) {
    delete raw[secretKey];
  }
  const merged = { ...DEFAULT_SETTINGS, ...raw };
  if (!isValidTimeZone(merged.timezone)) merged.timezone = DEFAULT_SETTINGS.timezone;
  if (!merged.workbenchName?.trim()) merged.workbenchName = DEFAULT_WORKBENCH_NAME;
  return merged;
}

export function getOrCreateMcpPreviewSecret(): string {
  const existing = getAppSetting("mcpPreviewSecret", "").trim();
  if (existing.length >= 64) return existing;
  const generated = randomBytes(32).toString("hex");
  const now = nowIso();
  sqlite.prepare(
    "INSERT INTO settings (key,value,updated_at) VALUES ('mcpPreviewSecret',?,?) ON CONFLICT(key) DO NOTHING",
  ).run(generated, now);
  const stored = getAppSetting("mcpPreviewSecret", "").trim();
  if (stored.length >= 64) return stored;
  sqlite.prepare(
    "INSERT INTO settings (key,value,updated_at) VALUES ('mcpPreviewSecret',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
  ).run(generated, now);
  return generated;
}

export function getCalendarToken(): string | null {
  const val = getAppSetting("calendarToken", "").trim();
  return val || null;
}

export function rotateCalendarToken(): string {
  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const now = nowIso();
  sqlite.prepare(
    "INSERT INTO settings (key,value,updated_at) VALUES ('calendarToken',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
  ).run(token, now);
  return token;
}

export function revokeCalendarToken(): void {
  sqlite.prepare("DELETE FROM settings WHERE key = 'calendarToken'").run();
}

export function getAppTimeZone(): string {
  return getAllSettings().timezone;
}

export function saveAppSettings(input: unknown) {
  const parsed = settingsPatchSchema.parse(input);
  const statement = sqlite.prepare(
    "INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
  );
  const now = nowIso();
  sqlite.transaction(() => {
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined) statement.run(key, String(value), now);
    }
  })();
  return getAllSettings();
}
