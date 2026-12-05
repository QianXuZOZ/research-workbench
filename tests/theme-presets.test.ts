import { describe, expect, it } from "vitest";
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
  it("defaults to the Signal Console preset and keeps legacy presets compatible", () => {
    expect(defaultThemeConfig.preset).toBe("signal");
    expect("signal" in themePresets).toBe(true);
    const legacyIds: ThemePresetId[] = [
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
    for (const id of legacyIds) {
      expect(normalizeThemeConfig({ preset: id }).preset).toBe(id);
    }
    expect(normalizeThemeConfig({ preset: "unknown" as ThemePresetId }).preset).toBe("signal");
  });

  it("ensures every preset meets WCAG contrast on primary, accent, success, and brand mark", () => {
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

        expect(contrastRatio(vars["--on-primary"], vars["--navy"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--on-accent"], vars["--cyan"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--on-success"], vars["--success"])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars["--brand-mark-fg"], vars["--brand-mark-bg"])).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("renders valid SSR theme CSS variables for both light and dark modes", () => {
    const css = buildThemeStyleText(defaultThemeConfig);
    expect(css).toContain(":root{");
    expect(css).toContain(':root[data-theme="dark"]{');
    expect(css).toContain("--navy:#082b55");
    expect(css).toContain("--cyan:#06727a");
    expect(css).toContain("--brand-mark-bg:#26c3c0");
  });
});
