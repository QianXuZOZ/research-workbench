"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Award, GitCompareArrows, X } from "lucide-react";
import { formatDate } from "@/lib/client-api";
import { getStatusLabel } from "@/lib/module-config";
import { buildRunComparison } from "@/lib/run-compare";

export function RunsCompareModal({
  open,
  runs,
  onClose,
}: {
  open: boolean;
  runs: Record<string, unknown>[];
  onClose: () => void;
}) {
  const [diffOnly, setDiffOnly] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const comparison = useMemo(() => buildRunComparison(runs), [runs]);

  if (!open || !runs.length) return null;

  const visibleParamKeys = diffOnly ? comparison.changedParamKeys : comparison.paramKeys;
  const visibleMetricKeys = diffOnly ? comparison.changedMetricKeys : comparison.metricKeys;
  const changedParamSet = new Set(comparison.changedParamKeys);
  const changedMetricSet = new Set(comparison.changedMetricKeys);
  const bestSet = new Set(comparison.bestErrorRunIds);

  return (
    <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="sheet-panel compare-modal" role="dialog" aria-modal="true" aria-label="实验运行工况对比">
        <header>
          <div>
            <h2><GitCompareArrows size={19} /> 实验运行工况对比（{runs.length} 组）</h2>
            <p>自动提取 JSON 或键值对格式（如 `参数名: 值`）的参数与结果指标进行横向对照。</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button>
        </header>

        <div className="compare-toolbar">
          <label className="compare-diff-toggle">
            <input type="checkbox" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} />
            <span>仅显示存在差异的字段</span>
          </label>
          <span className="compare-hint">
            参数项 {comparison.paramKeys.length} 个（差异 {comparison.changedParamKeys.length}） · 结果项 {comparison.metricKeys.length} 个（差异 {comparison.changedMetricKeys.length}）
          </span>
        </div>

        <div className="compare-table-wrap">
          <table className="compare-table">
            <thead>
              <tr>
                <th>对比维度</th>
                {comparison.runs.map((run) => {
                  const id = String(run.id ?? "");
                  return (
                    <th key={id}>
                      <Link href={`/runs/${id}`}>{String(run.title ?? "未命名运行")}</Link>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>运行状态</th>
                {comparison.runs.map((run) => (
                  <td key={String(run.id)}>
                    <span className={`status-badge status-${String(run.status ?? "planned")}`}>
                      {getStatusLabel("runs", String(run.status ?? "planned"))}
                    </span>
                  </td>
                ))}
              </tr>
              <tr>
                <th>运行日期</th>
                {comparison.runs.map((run) => {
                  const runAt = run.runAt ?? run.run_at;
                  return <td key={String(run.id)}>{runAt ? formatDate(String(runAt)) : "未设置"}</td>;
                })}
              </tr>
              <tr>
                <th>误差指标</th>
                {comparison.runs.map((run) => {
                  const id = String(run.id ?? "");
                  const err = run.errorMetric ?? run.error_metric;
                  const isBest = bestSet.has(id);
                  return (
                    <td key={id}>
                      {err == null || err === "" ? "—" : (
                        <span className="compare-error-val">
                          <strong>{String(err)}</strong>
                          {isBest && <span className="compare-best-badge"><Award size={12} />最优</span>}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>

              {visibleParamKeys.length > 0 && (
                <tr className="compare-group-row">
                  <th colSpan={comparison.runs.length + 1}>输入参数 / 工况配置</th>
                </tr>
              )}
              {visibleParamKeys.map((key) => (
                <tr key={`p-${key}`} className={changedParamSet.has(key) ? "compare-diff-row" : ""}>
                  <th>{key}</th>
                  {comparison.runs.map((run) => {
                    const id = String(run.id ?? "");
                    return <td key={`${id}-p-${key}`}>{comparison.parsedParamsByRunId[id]?.[key] ?? "—"}</td>;
                  })}
                </tr>
              ))}

              {visibleMetricKeys.length > 0 && (
                <tr className="compare-group-row">
                  <th colSpan={comparison.runs.length + 1}>结果指标</th>
                </tr>
              )}
              {visibleMetricKeys.map((key) => (
                <tr key={`m-${key}`} className={changedMetricSet.has(key) ? "compare-diff-row" : ""}>
                  <th>{key}</th>
                  {comparison.runs.map((run) => {
                    const id = String(run.id ?? "");
                    return <td key={`${id}-m-${key}`}>{comparison.parsedMetricsByRunId[id]?.[key] ?? "—"}</td>;
                  })}
                </tr>
              ))}

              <tr className="compare-group-row">
                <th colSpan={comparison.runs.length + 1}>原始结果摘要</th>
              </tr>
              <tr>
                <th>结果摘要</th>
                {comparison.runs.map((run) => {
                  const summary = run.resultSummary ?? run.result_summary;
                  return <td key={`${String(run.id)}-raw`} className="compare-raw-cell">{summary ? String(summary) : "—"}</td>;
                })}
              </tr>
            </tbody>
          </table>
        </div>

        <footer>
          <button type="button" className="button secondary" onClick={onClose}>关闭</button>
        </footer>
      </section>
    </div>
  );
}
