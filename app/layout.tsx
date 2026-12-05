import type { Metadata } from "next";
import "@fontsource-variable/noto-sans-sc";
import "@fontsource-variable/manrope";
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "电研工作台", template: "%s · 电研工作台" },
  description: "面向电力系统科研人员的个人项目、论文、专利、成长与晋升工作台。",
  icons: { icon: "/favicon.svg" },
};

const themeInitScript = `(() => {
  try {
    const raw = localStorage.getItem("research-workbench-theme");
    const cfg = raw ? JSON.parse(raw) : {};
    const rawMode = cfg && (cfg.mode === "light" || cfg.mode === "dark" || cfg.mode === "system") ? cfg.mode : "system";
    const mode = rawMode === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : rawMode;
    const root = document.documentElement;
    root.dataset.theme = mode;
    root.dataset.themePreset = (cfg && typeof cfg.preset === "string" && cfg.preset) || "paper-ink";
    const varsRaw = localStorage.getItem("research-workbench-theme-vars");
    if (varsRaw) {
      const vars = JSON.parse(varsRaw);
      const map = vars && vars[mode];
      if (map && typeof map === "object") {
        for (const [k, v] of Object.entries(map)) {
          if (/^--[a-z0-9-]+$/.test(k) && typeof v === "string") root.style.setProperty(k, v);
        }
      }
    }
  } catch {}
})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
