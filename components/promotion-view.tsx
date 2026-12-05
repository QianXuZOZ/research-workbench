"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Archive, Award, Check, CheckCircle2, ChevronDown, ChevronUp, Download, Link2, Pencil, Plus, RefreshCw, Scale, ShieldAlert, Target, Trash2, X } from "lucide-react";
import { apiFetch, formatDate } from "@/lib/client-api";
import { moduleLabels, modules, promotionSourceLabels, getStatusLabel } from "@/lib/module-config";
import {
  buildPromotionSourceFilter,
  DEFAULT_PROMOTION_STATUS,
  getPromotionStatusOptions,
  resolvePromotionStatusFilter,
} from "@/lib/promotion-filter";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";

type AutoEvidence = { id: string; type: string; title: string; status?: string; date: string | null };
type ManualEvidence = { id: string; entityType: string; entityId: string; title: string; path: string | null; note: string | null; createdAt: string };
type Metric = {
  id: string;
  cycle_id: string;
  category: string;
  name: string;
  metric_type: string;
  source_type: string;
  source_filter: string | null;
  target_value: number;
  manual_value: number;
  weight: number;
  required: number | boolean;
  evidence_notes: string | null;
  current: number;
  target: number;
  ratio: number;
  met: boolean;
  filterLabel?: string;
  effectiveStatuses?: string[] | null;
  inProgressCount?: number;
  evidence: AutoEvidence[];
  manualEvidence: ManualEvidence[];
};
type Cycle = {
  id: string;
  title: string;
  target_role: string | null;
  status: string;
  starts_at: string | null;
  due_at: string | null;
  notes: string | null;
  progress: number;
  requiredGaps: number;
  metrics: Metric[];
};

const emptyCycleForm = { title: "", targetRole: "", status: "active", startsAt: "", dueAt: "", notes: "" };
const emptyMetricForm = { category: "科研成果", name: "", metricType: "count", sourceType: "manual", targetValue: "1", manualValue: "0", weight: "1", required: false, statusFilter: "", evidenceNotes: "" };

const cycleStatusLabel: Record<string, string> = {
  planning: "筹备中",
  active: "当前周期",
  submitted: "已申报",
  completed: "已完成",
};

export function PromotionView() {
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const [cycleOpen, setCycleOpen] = useState(false);
  const [editingCycle, setEditingCycle] = useState<Cycle | null>(null);
  const [cycle, setCycle] = useState(emptyCycleForm);

  const [metricOpen, setMetricOpen] = useState(false);
  const [editingMetric, setEditingMetric] = useState<Metric | null>(null);
  const [activeCycle, setActiveCycle] = useState("");
  const [metric, setMetric] = useState(emptyMetricForm);

  const [expandedMetricId, setExpandedMetricId] = useState<string | null>(null);
  const [evidenceType, setEvidenceType] = useState("papers");
  const [evidenceOptions, setEvidenceOptions] = useState<Record<string, unknown>[]>([]);
  const [evidenceId, setEvidenceId] = useState("");
  const [evidenceNote, setEvidenceNote] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    setLoadError("");
    apiFetch<{ items: Cycle[] }>("/api/promotion/cycles")
      .then((data) => {
        setCycles(data.items);
        setLoading(false);
      })
      .catch((e) => {
        setLoadError(e instanceof Error ? e.message : "晋升指标加载失败");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!expandedMetricId) return;
    apiFetch<{ items: Record<string, unknown>[] }>(`/api/records/${evidenceType}?limit=200`)
      .then((res) => {
        setEvidenceOptions(res.items);
        setEvidenceId("");
      })
      .catch(() => setEvidenceOptions([]));
  }, [evidenceType, expandedMetricId]);

  useEffect(() => {
    if (!cycleOpen && !metricOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setCycleOpen(false);
        setMetricOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleOpen, metricOpen]);

  function openNewCycle() {
    setEditingCycle(null);
    setCycle(emptyCycleForm);
    setActionError("");
    setCycleOpen(true);
  }

  function openEditCycle(item: Cycle) {
    setEditingCycle(item);
    setCycle({
      title: item.title,
      targetRole: item.target_role ?? "",
      status: item.status ?? "active",
      startsAt: item.starts_at ?? "",
      dueAt: item.due_at ?? "",
      notes: item.notes ?? "",
    });
    setActionError("");
    setCycleOpen(true);
  }

  function openNewMetric(cycleId: string) {
    setEditingMetric(null);
    setActiveCycle(cycleId);
    setMetric(emptyMetricForm);
    setActionError("");
    setMetricOpen(true);
  }

  function openEditMetric(item: Metric) {
    const statusFilter = resolvePromotionStatusFilter(item.source_type, item.source_filter).formValue;
    setEditingMetric(item);
    setActiveCycle(item.cycle_id);
    setMetric({
      category: item.category,
      name: item.name,
      metricType: item.metric_type,
      sourceType: item.source_type,
      targetValue: String(item.target_value),
      manualValue: String(item.manual_value),
      weight: String(item.weight),
      required: Boolean(item.required),
      statusFilter,
      evidenceNotes: item.evidence_notes ?? "",
    });
    setActionError("");
    setMetricOpen(true);
  }

  async function saveCycle(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      const payload = {
        ...cycle,
        targetRole: cycle.targetRole || null,
        startsAt: cycle.startsAt || null,
        dueAt: cycle.dueAt || null,
        notes: cycle.notes || null,
      };
      await apiFetch(editingCycle ? `/api/promotion/cycles/${editingCycle.id}` : "/api/promotion/cycles", {
        method: editingCycle ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      setCycleOpen(false);
      setEditingCycle(null);
      setCycle(emptyCycleForm);
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "保存周期失败");
    } finally {
      setBusy(false);
    }
  }

  async function archiveCycle(item: Cycle) {
    if (!confirm(`确定归档评审周期“${item.title}”？`)) return;
    setActionError("");
    try {
      await apiFetch(`/api/promotion/cycles/${item.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "归档周期失败");
    }
  }

  async function saveMetric(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      const payload = {
        ...(editingMetric ? {} : { cycleId: activeCycle }),
        category: metric.category,
        name: metric.name,
        metricType: metric.metricType,
        sourceType: metric.sourceType,
        targetValue: Number(metric.targetValue),
        manualValue: Number(metric.manualValue),
        weight: Number(metric.weight),
        required: metric.required,
        sourceFilter: buildPromotionSourceFilter(
          metric.sourceType,
          metric.statusFilter,
          editingMetric && editingMetric.source_type === metric.sourceType ? editingMetric.source_filter : undefined,
        ),
        evidenceNotes: metric.evidenceNotes || null,
      };
      await apiFetch(editingMetric ? `/api/promotion/metrics/${editingMetric.id}` : "/api/promotion/metrics", {
        method: editingMetric ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      setMetricOpen(false);
      setEditingMetric(null);
      setMetric(emptyMetricForm);
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "保存指标失败");
    } finally {
      setBusy(false);
    }
  }

  async function updateManual(item: Metric, value: number) {
    if (!Number.isFinite(value) || value < 0 || value === item.current) return;
    setActionError("");
    try {
      await apiFetch(`/api/promotion/metrics/${item.id}`, { method: "PATCH", body: JSON.stringify({ manualValue: value }) });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "更新数值失败");
    }
  }

  async function removeMetric(id: string) {
    if (!confirm("删除这个晋升指标？")) return;
    setActionError("");
    try {
      await apiFetch(`/api/promotion/metrics/${id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "删除指标失败");
    }
  }

  async function addManualEvidence(metricId: string) {
    if (!evidenceId) return;
    setActionError("");
    setBusy(true);
    try {
      await apiFetch("/api/promotion/evidence", {
        method: "POST",
        body: JSON.stringify({ metricId, entityType: evidenceType, entityId: evidenceId, note: evidenceNote || null }),
      });
      setEvidenceId("");
      setEvidenceNote("");
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "关联证据失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeManualEvidence(evidenceLinkId: string) {
    setActionError("");
    try {
      await apiFetch(`/api/promotion/evidence?id=${encodeURIComponent(evidenceLinkId)}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "移除证据失败");
    }
  }

  if (loadError) {
    return (
      <div className="load-error">
        <ShieldAlert size={28} />
        <h2>晋升看板加载失败</h2>
        <p>{loadError}</p>
        <button className="button secondary" onClick={load}><RefreshCw size={16} />重试</button>
      </div>
    );
  }

  if (loading && !cycles.length) {
    return <div className="table-skeleton">{[1, 2, 3].map((i) => <span key={i} />)}</div>;
  }

  return (
    <div className="promotion-page">
      <PageHeader
        title="晋升管理"
        description="把评审条件转化为持续更新的证据清单与差距视图。"
        actions={
          <>
            {cycles.length > 0 && (
              <a className="button secondary" href="/api/promotion/export"><Download size={15} />导出汇报 (.md)</a>
            )}
            <button className="button primary" onClick={openNewCycle}><Plus size={16} />新建评审周期</button>
          </>
        }
      />

      {actionError && <p className="form-error settings-error" role="alert">{actionError}</p>}

      {cycles.length ? (
        <div className="promotion-stack">
          {cycles.map((item) => (
            <section className="promotion-cycle" key={item.id}>
              <header>
                <div className="promotion-dial" style={{ "--progress": `${item.progress}%` } as React.CSSProperties}>
                  <strong>{item.progress}%</strong><span>完成度</span>
                </div>
                <div>
                  <span className={`status-badge status-${item.status}`}>{cycleStatusLabel[item.status] ?? item.status}</span>
                  <h2>{item.title}</h2>
                  <p>{item.target_role ?? "未设置目标职级"} · {item.due_at ? `${formatDate(item.due_at)} 截止` : "未设置截止日期"}</p>
                </div>
                <div className="cycle-summary">
                  <span><Target size={17} /><strong>{item.metrics.length}</strong> 项指标</span>
                  <span className={item.requiredGaps ? "warn" : "ok"}>
                    {item.requiredGaps ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
                    <strong>{item.requiredGaps}</strong> 个必达缺口
                  </span>
                </div>
                <div className="page-actions">
                  <a className="button secondary" href={`/api/promotion/export?cycleId=${encodeURIComponent(item.id)}`}><Download size={14} />导出</a>
                  <button className="button secondary" onClick={() => openEditCycle(item)}><Pencil size={14} />编辑周期</button>
                  <button className="button secondary" onClick={() => archiveCycle(item)}><Archive size={14} />归档</button>
                  <button className="button secondary" onClick={() => openNewMetric(item.id)}><Plus size={15} />添加指标</button>
                </div>
              </header>

              <div className="metrics-table">
                <div className="metrics-head"><span>指标与来源</span><span>当前 / 目标</span><span>权重</span><span>完成度</span><span>操作</span></div>
                {item.metrics.length ? item.metrics.map((m) => {
                  const isExpanded = expandedMetricId === m.id;
                  const totalEvidence = m.evidence.length + m.manualEvidence.length;
                  return (
                    <div key={m.id} className="metric-block">
                      <div className="metric-row">
                        <div>
                          <span className="metric-icon">{m.required ? <Target size={17} /> : <Scale size={17} />}</span>
                          <div>
                            <strong>{m.name}</strong>
                            <small>
                              {m.category} · {promotionSourceLabels[m.source_type] ?? m.source_type}
                              {m.source_type !== "manual" && m.filterLabel ? `（${m.filterLabel}）` : ""}
                              {m.required ? " · 必达" : ""} · {totalEvidence} 条证据
                              {Number(m.inProgressCount ?? 0) > 0 ? ` · 另有 ${m.inProgressCount} 项进行中未计入` : ""}
                            </small>
                          </div>
                        </div>
                        <div>
                          {m.source_type === "manual" ? (
                            <input
                              key={`${m.id}-${m.current}`}
                              className="metric-value-input"
                              type="number"
                              step="any"
                              min="0"
                              defaultValue={m.current}
                              onBlur={(e) => updateManual(m, Number(e.target.value))}
                            />
                          ) : (
                            <strong>{m.current}</strong>
                          )}
                          <span> / {m.target}</span>
                        </div>
                        <div>{Number(m.weight).toFixed(1)}</div>
                        <div>
                          <div className="progress-track"><i style={{ width: `${Math.round(m.ratio * 100)}%` }} /></div>
                          <span>{Math.round(m.ratio * 100)}%</span>
                        </div>
                        <div className="metric-row-actions">
                          <button
                            className="icon-button"
                            onClick={() => setExpandedMetricId(isExpanded ? null : m.id)}
                            aria-label="展开证据明细"
                            title="查看与关联证据"
                          >
                            {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                          </button>
                          <button className="icon-button" onClick={() => openEditMetric(m)} aria-label="编辑指标"><Pencil size={14} /></button>
                          <button className="icon-button danger" onClick={() => removeMetric(m.id)} aria-label="删除指标"><Trash2 size={15} /></button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="evidence-panel">
                          <div className="evidence-columns">
                            <div>
                              <h4>自动匹配记录（{m.evidence.length}）</h4>
                              {m.evidence.length ? (
                                <ul>
                                  {m.evidence.map((ev) => (
                                    <li key={ev.id}>
                                      <Link href={`/${ev.type}/${ev.id}`}>{ev.title}</Link>
                                      <small>{ev.status ? `${getStatusLabel(ev.type, ev.status)} · ` : ""}{ev.date ? formatDate(ev.date) : "未设日期"}</small>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="subtle-empty">暂无自动匹配记录。</p>
                              )}
                            </div>
                            <div>
                              <h4>显式关联证据（{m.manualEvidence.length}）</h4>
                              {m.manualEvidence.length ? (
                                <ul>
                                  {m.manualEvidence.map((ev) => (
                                    <li key={ev.id}>
                                      <div>
                                        {ev.path ? <Link href={ev.path}>{ev.title}</Link> : <span>{ev.title}</span>}
                                        <small>{moduleLabels[ev.entityType] ?? ev.entityType}{ev.note ? ` · ${ev.note}` : ""}</small>
                                      </div>
                                      <button className="icon-button danger" onClick={() => removeManualEvidence(ev.id)} aria-label="移除证据"><X size={14} /></button>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="subtle-empty">尚未手动关联支撑材料。</p>
                              )}
                              <div className="evidence-add">
                                <select value={evidenceType} onChange={(e) => setEvidenceType(e.target.value)}>
                                  {Object.values(modules).map((mod) => <option key={mod.type} value={mod.type}>{mod.singular}</option>)}
                                </select>
                                <select value={evidenceId} onChange={(e) => setEvidenceId(e.target.value)}>
                                  <option value="">选择关联记录</option>
                                  {evidenceOptions.map((opt) => <option key={String(opt.id)} value={String(opt.id)}>{String(opt.title)}</option>)}
                                </select>
                                <input value={evidenceNote} onChange={(e) => setEvidenceNote(e.target.value)} placeholder="备注（可选）" />
                                <button type="button" className="button secondary" disabled={!evidenceId || busy} onClick={() => addManualEvidence(m.id)}>
                                  <Link2 size={14} />关联证据
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }) : <div className="inline-empty"><Award size={22} /><p>添加论文、项目、专利或手工指标，开始计算差距。</p></div>}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={Award}
          title="建立一个晋升评审周期"
          description="按你所在单位的规则配置必达项与加分项，工作台会从科研记录中自动汇总。"
          action={<button className="button primary" onClick={openNewCycle}><Plus size={16} />新建评审周期</button>}
        />
      )}

      {cycleOpen && (
        <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && setCycleOpen(false)}>
          <section className="sheet-panel">
            <header>
              <div><h2>{editingCycle ? "编辑评审周期" : "新建评审周期"}</h2><p>记录目标职级和预计申报时间。</p></div>
              <button className="icon-button" onClick={() => setCycleOpen(false)} aria-label="关闭"><X size={20} /></button>
            </header>
            <form onSubmit={saveCycle}>
              <div className="form-grid">
                <label className="wide"><span>周期名称<b>*</b></span><input value={cycle.title} onChange={(e) => setCycle({ ...cycle, title: e.target.value })} placeholder="例如：2027 年副教授评审" required /></label>
                <label><span>目标职级</span><input value={cycle.targetRole} onChange={(e) => setCycle({ ...cycle, targetRole: e.target.value })} /></label>
                <label>
                  <span>周期状态</span>
                  <select value={cycle.status} onChange={(e) => setCycle({ ...cycle, status: e.target.value })}>
                    <option value="planning">筹备中</option>
                    <option value="active">当前周期</option>
                    <option value="submitted">已申报</option>
                    <option value="completed">已完成</option>
                  </select>
                </label>
                <label><span>开始日期</span><input type="date" value={cycle.startsAt} onChange={(e) => setCycle({ ...cycle, startsAt: e.target.value })} /></label>
                <label><span>申报截止</span><input type="date" value={cycle.dueAt} onChange={(e) => setCycle({ ...cycle, dueAt: e.target.value })} /></label>
                <label className="wide"><span>说明</span><textarea rows={4} value={cycle.notes} onChange={(e) => setCycle({ ...cycle, notes: e.target.value })} /></label>
              </div>
              <footer>
                <button type="button" className="button ghost" onClick={() => setCycleOpen(false)}>取消</button>
                <button className="button primary" disabled={busy}>保存周期</button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {metricOpen && (
        <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && setMetricOpen(false)}>
          <section className="sheet-panel">
            <header>
              <div><h2>{editingMetric ? "编辑晋升指标" : "添加晋升指标"}</h2><p>可自动从科研记录计数，也可手工维护。</p></div>
              <button className="icon-button" onClick={() => setMetricOpen(false)} aria-label="关闭"><X size={20} /></button>
            </header>
            <form onSubmit={saveMetric}>
              <div className="form-grid">
                <label><span>指标类别</span><input value={metric.category} onChange={(e) => setMetric({ ...metric, category: e.target.value })} required /></label>
                <label><span>指标名称<b>*</b></span><input value={metric.name} onChange={(e) => setMetric({ ...metric, name: e.target.value })} required /></label>
                <label>
                  <span>数据来源</span>
                  <select
                    value={metric.sourceType}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setMetric({
                        ...metric,
                        sourceType: nextType,
                        statusFilter: DEFAULT_PROMOTION_STATUS[nextType] ?? "",
                      });
                    }}
                  >
                    <option value="manual">手工记录</option>
                    <option value="papers">论文成果</option>
                    <option value="projects">项目管理</option>
                    <option value="patents">专利管理</option>
                    <option value="growth">个人成长</option>
                  </select>
                </label>
                <label>
                  <span>统计口径</span>
                  {metric.sourceType === "manual" ? (
                    <select value="" disabled>
                      <option value="">手工维护（无需筛选）</option>
                    </select>
                  ) : (
                    <select value={metric.statusFilter} onChange={(e) => setMetric({ ...metric, statusFilter: e.target.value })}>
                      {getPromotionStatusOptions(metric.sourceType, metric.statusFilter).map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  )}
                </label>
                <label><span>目标值</span><input type="number" min="0" step="any" value={metric.targetValue} onChange={(e) => setMetric({ ...metric, targetValue: e.target.value })} /></label>
                <label><span>当前值</span><input type="number" min="0" step="any" value={metric.manualValue} onChange={(e) => setMetric({ ...metric, manualValue: e.target.value })} disabled={metric.sourceType !== "manual"} /></label>
                <label><span>权重</span><input type="number" min="0" step="0.1" value={metric.weight} onChange={(e) => setMetric({ ...metric, weight: e.target.value })} /></label>
                <label className="checkbox-label"><input type="checkbox" checked={metric.required} onChange={(e) => setMetric({ ...metric, required: e.target.checked })} /><span>设为必达项</span></label>
                <label className="wide"><span>证据说明</span><textarea rows={3} value={metric.evidenceNotes} onChange={(e) => setMetric({ ...metric, evidenceNotes: e.target.value })} /></label>
              </div>
              <footer>
                <button type="button" className="button ghost" onClick={() => setMetricOpen(false)}>取消</button>
                <button className="button primary" disabled={busy}><Check size={16} />保存指标</button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
