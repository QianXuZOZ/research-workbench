"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FilePenLine, FlaskConical, ShieldCheck } from "lucide-react";
import type { DashboardTelemetry, TelemetryDay } from "@/lib/dashboard-data";

type HeatmapMode = "total" | "edits" | "outputs";

const HEATMAP_MODES: readonly { key: HeatmapMode; label: string; unit: string }[] = [
  { key: "total", label: "综合推进", unit: "次推进" },
  { key: "edits", label: "记录修订", unit: "次变动" },
  { key: "outputs", label: "任务与实验", unit: "项闭环" },
];

const WEEKDAY_LABELS = ["一", "", "三", "", "五", "", ""];

function Sparkline({ series, label }: { series: number[]; label: string }) {
  const rawId = useId();
  const gradId = `spark-${rawId.replace(/:/g, "")}`;
  const width = 240;
  const height = 44;
  const baseline = 41;
  const topPad = 4;

  const { linePoints, areaPoints } = useMemo(() => {
    const safe = series.length >= 2 ? series : [0, ...(series.length ? series : [0])];
    const maxVal = Math.max(0, ...safe);
    const spanX = width;
    const step = spanX / (safe.length - 1);
    const coords = safe.map((val, idx) => {
      const x = Number((idx * step).toFixed(2));
      const y = maxVal > 0
        ? Number((baseline - (val / maxVal) * (baseline - topPad)).toFixed(2))
        : baseline - 1;
      return `${x},${y}`;
    });
    return {
      linePoints: coords.join(" "),
      areaPoints: `0,${baseline} ${coords.join(" ")} ${width},${baseline}`,
    };
  }, [series]);

  return (
    <svg
      className="telemetry-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--cyan)" stopOpacity="0.18" />
          <stop offset="100%" stopColor="var(--cyan)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${gradId})`} points={areaPoints} />
      <polyline
        fill="none"
        stroke="var(--cyan)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePoints}
      />
    </svg>
  );
}

function dayMetric(day: TelemetryDay, mode: HeatmapMode): number {
  if (mode === "edits") return day.edits;
  if (mode === "outputs") return day.outputs;
  return day.total;
}

export function TelemetryPanel({ telemetry }: { telemetry: DashboardTelemetry }) {
  const [mode, setMode] = useState<HeatmapMode>("total");
  const [hovered, setHovered] = useState<TelemetryDay | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const weeks = useMemo(() => {
    const grouped: TelemetryDay[][] = [];
    for (const day of telemetry.heatmap.days) {
      const last = grouped[grouped.length - 1];
      if (!last || last[0].weekStart !== day.weekStart) {
        grouped.push([day]);
      } else {
        last.push(day);
      }
    }
    return grouped;
  }, [telemetry.heatmap.days]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  const activeMode = HEATMAP_MODES.find((item) => item.key === mode) ?? HEATMAP_MODES[0];

  const { maxVal, modeTotal } = useMemo(() => {
    let max = 0;
    let sum = 0;
    for (const day of telemetry.heatmap.days) {
      const v = dayMetric(day, mode);
      sum += v;
      if (v > max) max = v;
    }
    return { maxVal: max, modeTotal: sum };
  }, [telemetry.heatmap.days, mode]);

  const monthLabels = useMemo(() => {
    return weeks.map((week, idx) => {
      const firstOfMonth = week.find((d) => d.date.endsWith("-01"));
      if (firstOfMonth) return `${Number(firstOfMonth.date.slice(5, 7))}月`;
      if (idx === 0) {
        const nextHasFirst = weeks[1]?.some((d) => d.date.endsWith("-01"));
        if (!nextHasFirst && week[0]) return `${Number(week[0].date.slice(5, 7))}月`;
      }
      return "";
    });
  }, [weeks]);

  return (
    <section className="telemetry-section" aria-label="科研运行遥测">
      <div className="telemetry-cards">
        <article className="telemetry-card">
          <header className="telemetry-card-head">
            <span className="telemetry-card-title"><ShieldCheck size={16} aria-hidden="true" />访问与活跃</span>
            <span className="telemetry-window">近 {telemetry.windowDays} 天</span>
          </header>
          <strong className="telemetry-value">{telemetry.access.activeDays30d} 天</strong>
          <div className="telemetry-breakdown">
            <span>{telemetry.access.logins30d} 次登录</span>
            <span>MCP 写入 {telemetry.access.mcpActions30d} 次</span>
            <span className={telemetry.access.failedLogins30d > 0 ? "telemetry-danger" : ""}>
              {telemetry.access.failedLogins30d > 0 ? `${telemetry.access.failedLogins30d} 次失败拦截` : "登录保护正常"}
            </span>
          </div>
          <Sparkline series={telemetry.access.series30d} label="近 30 天每日活跃与访问趋势" />
        </article>

        <article className="telemetry-card">
          <header className="telemetry-card-head">
            <span className="telemetry-card-title"><FilePenLine size={16} aria-hidden="true" />记录与修订</span>
            <span className="telemetry-window">近 {telemetry.windowDays} 天</span>
          </header>
          <strong className="telemetry-value">{telemetry.edits.total30d}</strong>
          <div className="telemetry-breakdown">
            <span>{telemetry.edits.created30d} 新增</span>
            <span>{telemetry.edits.updated30d} 修订</span>
            <span>AI (MCP) 协助占比 {telemetry.edits.mcpSharePct}%</span>
          </div>
          <Sparkline series={telemetry.edits.series30d} label="近 30 天每日新增与修订趋势" />
        </article>

        <article className="telemetry-card">
          <header className="telemetry-card-head">
            <span className="telemetry-card-title"><FlaskConical size={16} aria-hidden="true" />推进闭环</span>
            <span className="telemetry-window">近 {telemetry.windowDays} 天</span>
          </header>
          <strong className="telemetry-value">{telemetry.progress.total30d} 项</strong>
          <div className="telemetry-breakdown">
            <span>{telemetry.progress.tasksCompleted30d} 任务完成</span>
            <span>{telemetry.progress.runs30d} Run</span>
            <span>{telemetry.progress.findings30d} 发现</span>
            <span>当前连续推进 {telemetry.streakDays} 天</span>
          </div>
          <Sparkline series={telemetry.progress.series30d} label="近 30 天每日任务与实验闭环趋势" />
        </article>
      </div>

      <section className="telemetry-heatmap-card" aria-label="科研节奏热力图">
        <header className="telemetry-heatmap-head">
          <div>
            <h2>科研节奏热力图</h2>
            <p>近 {telemetry.weeks} 周累计 {modeTotal} {activeMode.unit}，点击任意日期查看对应周复盘</p>
          </div>
          <div className="segmented" role="tablist" aria-label="热力图维度切换">
            {HEATMAP_MODES.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={mode === item.key}
                className={mode === item.key ? "active" : ""}
                onClick={() => setMode(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </header>

        <div className="heatmap-scroll" ref={scrollRef}>
          <div className="heatmap-matrix">
            <div className="heatmap-weekdays" aria-hidden="true">
              {WEEKDAY_LABELS.map((label, index) => (
                <span key={index}>{label}</span>
              ))}
            </div>
            <div className="heatmap-columns">
              {weeks.map((week, weekIdx) => (
                <div className="heatmap-week-col" key={week[0]?.weekStart ?? weekIdx}>
                  <div className="heatmap-week">
                    {week.map((day) => {
                      const val = dayMetric(day, mode);
                      const level = val <= 0 ? 0 : Math.min(4, Math.ceil((val / Math.max(1, maxVal)) * 4));
                      const label = `${day.date}：${activeMode.label} ${val}（任务完成 ${day.tasksCompleted}，实验 Run ${day.runsCount}，发现 ${day.findingsCount}，修订 ${day.edits}，登录 ${day.logins}）`;
                      return (
                        <Link
                          key={day.date}
                          href={`/reviews?week=${day.weekStart}`}
                          className={`heatmap-cell level-${level}`}
                          aria-label={label}
                          title={label}
                          onMouseEnter={() => setHovered(day)}
                          onFocus={() => setHovered(day)}
                          onMouseLeave={() => setHovered(null)}
                        />
                      );
                    })}
                  </div>
                  <span className="heatmap-month">{monthLabels[weekIdx]}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <footer className="heatmap-footer">
          <span className="heatmap-readout">
            {hovered
              ? `${hovered.date}：${activeMode.label} ${dayMetric(hovered, mode)}（任务完成 ${hovered.tasksCompleted}，实验 Run ${hovered.runsCount}，发现 ${hovered.findingsCount}，修订 ${hovered.edits}）`
              : "悬停格子查看当日明细，点击跳转对应周复盘"}
          </span>
          <div className="heatmap-legend" aria-label="强度图例">
            <span>少</span>
            {[0, 1, 2, 3, 4].map((lvl) => (
              <i key={lvl} className={`heatmap-legend-cell level-${lvl}`} aria-hidden="true" />
            ))}
            <span>多</span>
          </div>
        </footer>
      </section>
    </section>
  );
}
