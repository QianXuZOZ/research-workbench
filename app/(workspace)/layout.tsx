import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { sqlite } from "@/lib/db";
import { AppShell } from "@/components/app-shell";
import { buildThemeStyleText, normalizeThemeConfig } from "@/lib/theme-presets";
import { DEFAULT_WORKBENCH_NAME, getAllSettings, getAppSettings } from "@/lib/app-settings";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const workbenchName = getAppSettings(["workbenchName"]).workbenchName?.trim() || DEFAULT_WORKBENCH_NAME;
  return { title: { default: workbenchName, template: `%s · ${workbenchName}` } };
}

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession(); if (!session) redirect("/login");
  const settings = getAllSettings();
  const workbenchName = settings.workbenchName;
  const displayName = settings.displayName || "研究者";
  const timeZone = settings.timezone;
  let overrides = {}; try { overrides = JSON.parse(settings.themeOverrides ?? "{}"); } catch {}
  const initialTheme = normalizeThemeConfig({ preset: settings.themePreset as never, mode: settings.themeMode as never, overrides });
  const hasAvatar = Boolean(sqlite.prepare("SELECT 1 FROM attachments WHERE entity_type='profile' AND entity_id='avatar' LIMIT 1").get());
  return (
    <>
      <style id="workbench-ssr-theme" dangerouslySetInnerHTML={{ __html: buildThemeStyleText(initialTheme) }} />
      <AppShell workbenchName={workbenchName} email={session.email} displayName={displayName} avatarUrl={hasAvatar ? "/api/profile/avatar" : null} csrf={session.csrfToken} timeZone={timeZone} initialTheme={initialTheme} mustChangePassword={session.mustChangePassword}>{children}</AppShell>
    </>
  );
}
