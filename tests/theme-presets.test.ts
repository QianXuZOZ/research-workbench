import { describe, expect, it } from "vitest";
import { settingsPatchSchema } from "@/lib/app-settings";
import {
  buildThemeStyleText,
  contrastRatio,
  defaultThemeConfig,
  normalizeThemeConfig,
  resolveThemeVariables,
  themePresets,
  type ThemePresetId,
} from "@/lib/theme-presets";

describe("theme presets and WCAG contrast", () => {
  it("defaults to Paper & Ink preset and keeps Signal Console and legacy presets compatible", () => {
    expect(defaultThemeConfig.preset).toBe("paper-ink");
    expect("signal" in themePresets).toBe(true);
    expect("paper-ink" in themePresets).toBe(true);
    const presetIds: ThemePresetId[] = [
      "signal",
      "paper-ink",
      "codex",
      "github",
      "gruvbox",
      "catppuccin",
      "everforest",
      "linear",
      "notion",
      "one",
      "nord",
      "tokyo-night",
      "solarized",
    ];
    for (const id of presetIds) {
      expect(normalizeThemeConfig({ preset: id }).preset).toBe(id);
      expect(settingsPatchSchema.parse({ themePreset: id }).themePreset).toBe(id);
    }
    expect(normalizeThemeConfig({ preset: "unknown" as ThemePresetId }).preset).toBe("paper-ink");
  });

  it("ensures every preset meets WCAG contrast on primary, accent, success, brand mark, and active sidebar", () => {
    const presetIds = Object.keys(themePresets) as ThemePresetId[];
    for (const preset of presetIds) {
      for (const mode of ["light", "dark"] as const) {
        const vars = resolveThemeVariables({ preset, mode, overrides: {} }, mode);
        expect(vars["--navy"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--cyan"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--on-primary"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--on-accent"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--on-success"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--brand-mark-bg"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--brand-mark-fg"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--hero-bg"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--hero-fg"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--hero-accent"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--sidebar-active-fg"]).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(vars["--sidebar-active-icon"]).toMatch(/^#[0-9a-fA-F]{6}$/);

        expect(contrastRatio(vars["--on-primary"], vars["--navy"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--on-accent"], vars["--cyan"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--on-success"], vars["--success"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--brand-mark-fg"], vars["--brand-mark-bg"])).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio(vars["--sidebar-active-fg"], vars["--sidebar-active-bg"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--sidebar-active-icon"], vars["--sidebar-active-bg"])).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("renders warm paper and inverted black active pill tokens for paper-ink", () => {
    const lightVars = resolveThemeVariables({ preset: "paper-ink", mode: "light", overrides: {} }, "light");
    expect(lightVars["--paper"]).toBe("#f5f4f0");
    expect(lightVars["--sidebar-bg"]).toBe("#f9f8f6");
    expect(lightVars["--sidebar-active-bg"]).toBe("#141411");
    expect(lightVars["--sidebar-active-fg"]).toBe("#faf9f6");
  });

  it("renders valid SSR theme CSS variables for both light and dark modes", () => {
    const css = buildThemeStyleText(defaultThemeConfig);
    expect(css).toContain(":root{");
    expect(css).toContain(':root[data-theme="dark"]{');
    expect(css).toContain("--paper:#f5f4f0");
    expect(css).toContain("--navy:#141411");
    expect(css).toContain("--sidebar-active-bg:#141411");
    expect(css).toContain("--sidebar-active-fg:#faf9f6");
    expect(css).toContain("--brand-mark-bg:#141411");
  });
});
