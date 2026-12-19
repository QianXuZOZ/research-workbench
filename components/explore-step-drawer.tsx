"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BookmarkCheck,
  ChevronRight,
  Download,
  Edit3,
  FileText,
  GitBranch,
  History,
  Image as ImageIcon,
  Link2,
  ListTodo,
  Paperclip,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { MarkdownContent } from "@/components/markdown-content";
import { apiFetch, formatBytes, formatDate } from "@/lib/client-api";
import {
  CROSS_LINK_RELATIONS,
  STEP_DECISIONS,
  STEP_FEASIBILITIES,
  STEP_STATUSES,
  crossLinkRelationLabels,
  stepDecisionLabels,
  stepFeasibilityLabels,
  stepStatusLabels,
  type ResearchStep,
  type StepAttachment,
  type StepContextData,
  type StepDecision,
  type StepFeasibility,
  type StepStatus,
} from "@/lib/explore-types";

export function ExploreStepDrawer({
  stepId,
  allSteps,
  onClose,
  onSelectStep,
  onAddChild,
  onChanged,
  onDeleted,
}: {
  stepId: string | null;
  allSteps: ResearchStep[];
  onClose: () => void;
  onSelectStep: (id: string) => void;
  onAddChild: (step: ResearchStep) => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [context, setContext] = useState<StepContextData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [resultFormOpen, setResultFormOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState<StepAttachment | null>(null);

  // Edit form fields
  const [editTitle, setEditTitle] = useState("");
  const [editParentId, setEditParentId] = useState("");
  const [editGoal, setEditGoal] = useState("");
  const [editPlan, setEditPlan] = useState("");
  const [editCriteria, setEditCriteria] = useState("");
  const [editStatus, setEditStatus] = useState<StepStatus>("todo");
  const [editResult, setEditResult] = useState("");
  const [editFeasibility, setEditFeasibility] = useState<StepFeasibility>("unknown");
  const [editReason, setEditReason] = useState("");
  const [editDecision, setEditDecision] = useState<StepDecision>("pending");
  const [editEvidence, setEditEvidence] = useState("");
  const [editInOutline, setEditInOutline] = useState(false);
  const [editSection, setEditSection] = useState("");

  // Quick result form
  const [quickResult, setQuickResult] = useState("");
  const [quickAppendMode, setQuickAppendMode] = useState(false);
  const [quickFeasibility, setQuickFeasibility] = useState<StepFeasibility>("high");
  const [quickReason, setQuickReason] = useState("");
  const [quickEvidence, setQuickEvidence] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);

  // Cross-link add form
  const [linkTargetId, setLinkTargetId] = useState("");
  const [linkRelation, setLinkRelation] = useState("merges");

  const loadContext = useCallback(async (id: string) => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<StepContextData>(`/api/explore/steps/${id}`);
      setContext(data);
      const s = data.step;
      setEditTitle(s.title);
      setEditParentId(s.parentId ?? "");
      setEditGoal(s.goal ?? "");
      setEditPlan(s.plan ?? "");
      setEditCriteria(s.successCriteria ?? "");
      setEditStatus(s.status);
      setEditResult(s.result ?? "");
      setEditFeasibility(s.feasibility);
      setEditReason(s.feasibilityReason ?? "");
      setEditDecision(s.decision);
      setEditEvidence(s.evidence ?? "");
      setEditInOutline(s.inPaperOutline);
      setEditSection(s.outlineSection ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载步骤详情失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!stepId) {
      setContext(null);
      setEditing(false);
      setResultFormOpen(false);
      setConfirmDelete(false);
      setLightbox(null);
      return;
    }
    setEditing(false);
    setResultFormOpen(false);
    setConfirmDelete(false);
    setLightbox(null);
    setSelectedRevisionId(null);
    setNotice("");
    void loadContext(stepId);
  }, [stepId, loadContext]);

  useEffect(() => {
    if (!stepId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightbox) setLightbox(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepId, lightbox, onClose]);

  const invalidParentIds = useMemo(() => {
    if (!stepId) return new Set<string>();
    const childrenMap = new Map<string, string[]>();
    for (const s of allSteps) {
      if (!s.parentId) continue;
      const list = childrenMap.get(s.parentId) ?? [];
      list.push(s.id);
      childrenMap.set(s.parentId, list);
    }
    const blocked = new Set<string>();
    const queue = [stepId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (blocked.has(cur)) continue;
      blocked.add(cur);
      for (const childId of childrenMap.get(cur) ?? []) queue.push(childId);
    }
    return blocked;
  }, [stepId, allSteps]);

  if (!stepId) return null;

  async function quickPatch(patch: Record<string, unknown>) {
    if (!stepId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/explore/steps/${stepId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失败");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!stepId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/explore/steps/${stepId}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle,
          parentId: editParentId || null,
          goal: editGoal || null,
          plan: editPlan || null,
          successCriteria: editCriteria || null,
          status: editStatus,
          result: editResult || null,
          feasibility: editFeasibility,
          feasibilityReason: editReason || null,
          decision: editDecision,
          evidence: editEvidence || null,
          inPaperOutline: editInOutline,
          outlineSection: editSection || null,
        }),
      });
      setEditing(false);
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function submitQuickResult(e: React.FormEvent) {
    e.preventDefault();
    if (!stepId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/explore/steps/${stepId}`, {
        method: "PATCH",
        body: JSON.stringify({
          mode: "result",
          result: quickResult,
          feasibility: quickFeasibility,
          feasibilityReason: quickReason || null,
          evidence: quickEvidence || null,
          status: "done",
          append: quickAppendMode,
        }),
      });
      setResultFormOpen(false);
      setQuickResult("");
      setQuickAppendMode(false);
      setQuickReason("");
      setQuickEvidence("");
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "录入结论失败");
    } finally {
      setBusy(false);
    }
  }

  async function createTaskFromStep() {
    if (!step) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          title: step.title,
          kind: "task",
          status: "todo",
          priority: "medium",
          progress: 0,
          entityType: "steps",
          entityId: step.id,
          notes: step.goal ?? null,
        }),
      });
      setNotice("已创建关联任务并加入任务中心");
      window.setTimeout(() => setNotice(""), 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建任务失败");
    } finally {
      setBusy(false);
    }
  }

  async function restoreStepRev(revisionId: string) {
    if (!stepId) return;
    if (!confirm("确定回滚到此版本？当前内容会先自动保存为一个新版本。")) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/explore/steps/${stepId}`, {
        method: "PATCH",
        body: JSON.stringify({ restoreRevisionId: revisionId }),
      });
      setSelectedRevisionId(null);
      await loadContext(stepId);
      onChanged();
      setNotice("已回滚到所选历史版本");
      window.setTimeout(() => setNotice(""), 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : "版本回滚失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !stepId) return;
    setBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("entityType", "steps");
      formData.append("entityId", stepId);
      await apiFetch("/api/attachments", { method: "POST", body: formData });
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeAttachment(id: string) {
    if (!stepId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/attachments/${id}`, { method: "DELETE" });
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除附件失败");
    } finally {
      setBusy(false);
    }
  }

  async function addCrossLink(e: React.FormEvent) {
    e.preventDefault();
    if (!stepId || !linkTargetId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/links", {
        method: "POST",
        body: JSON.stringify({
          sourceType: "steps",
          sourceId: stepId,
          targetType: "steps",
          targetId: linkTargetId,
          relation: linkRelation,
        }),
      });
      setLinkTargetId("");
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建关联失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeCrossLink(linkId: string) {
    if (!stepId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/links?id=${encodeURIComponent(linkId)}`, { method: "DELETE" });
      await loadContext(stepId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除关联失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(cascade: boolean) {
    if (!stepId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/explore/steps/${stepId}?cascade=${cascade ? "1" : "0"}`, {
        method: "DELETE",
      });
      onDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  const step = context?.step;
  const imageAttachments = (context?.attachments ?? []).filter((a) => a.mimeType.startsWith("image/") && a.previewUrl);
  const otherAttachments = (context?.attachments ?? []).filter((a) => !(a.mimeType.startsWith("image/") && a.previewUrl));
  const linkCandidates = allSteps.filter((s) => s.id !== stepId);

  return (
    <>
      <div
        className="sheet-scrim"
        role="dialog"
        aria-modal="true"
        aria-label="研究步骤详情"
        onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      >
        <aside className="sheet-panel explore-drawer">
          <header className="explore-drawer-header">
            <div className="explore-drawer-title-wrap">
              {context && (
                <nav className="explore-breadcrumb" aria-label="步骤路径">
                  <span>{context.topic.title}</span>
                  {context.ancestors.map((anc) => (
                    <span key={anc.id} className="crumb-seg">
                      <ChevronRight size={13} />
                      <button type="button" onClick={() => onSelectStep(anc.id)}>{anc.title}</button>
                    </span>
                  ))}
                </nav>
              )}
              <h2>{step ? step.title : loading ? "加载研究步骤…" : "研究步骤"}</h2>
              {step && (
                <div className="explore-drawer-badges">
                  <span className={`feasibility-pill is-${step.feasibility}`}>
                    {stepFeasibilityLabels[step.feasibility]}
                    {step.feasibilityBy && <em>{step.feasibilityBy === "ai" ? "AI 建议" : "人工确认"}</em>}
                  </span>
                  <span className={`step-status-pill is-${step.status}`}>{stepStatusLabels[step.status]}</span>
                  <span className="decision-tag">{stepDecisionLabels[step.decision]}</span>
                </div>
              )}
            </div>
            <div className="explore-drawer-top-actions">
              {step && !editing && (
                <>
                  <button type="button" className="icon-button" title="转为待办任务" aria-label="转为待办任务" disabled={busy} onClick={() => void createTaskFromStep()}>
                    <ListTodo size={17} />
                  </button>
                  <button type="button" className="icon-button" title="在此步下新增子步骤" onClick={() => onAddChild(step)}>
                    <Plus size={17} />
                  </button>
                  <button type="button" className="icon-button" title="编辑步骤" onClick={() => setEditing(true)}>
                    <Edit3 size={17} />
                  </button>
                  <button type="button" className="icon-button" title="删除步骤" onClick={() => setConfirmDelete((v) => !v)}>
                    <Trash2 size={17} />
                  </button>
                </>
              )}
              <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
                <X size={18} />
              </button>
            </div>
          </header>

          {error && <p className="form-error">{error}</p>}
          {notice && <p className="explore-notice" role="status">{notice}</p>}

          {confirmDelete && step && (
            <div className="explore-delete-bar">
              <span>确认删除「{step.title}」？</span>
              <div className="explore-delete-actions">
                <button type="button" className="button secondary explore-mini-btn" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
                <button type="button" className="button danger-subtle explore-mini-btn" disabled={busy} onClick={() => handleDelete(false)}>
                  {context && context.children.length > 0 ? "仅删此步（子步上移）" : "确认删除"}
                </button>
                {context && context.children.length > 0 && (
                  <button type="button" className="button danger-subtle explore-mini-btn" disabled={busy} onClick={() => handleDelete(true)}>
                    连同 {context.children.length}+ 子树删除
                  </button>
                )}
              </div>
            </div>
          )}

          {loading && !step ? (
            <div className="explore-drawer-loading">正在读取步骤上下文与附件…</div>
          ) : step && editing ? (
            <form onSubmit={saveEdit}>
              <div className="form-grid">
                <label className="wide">
                  <span>步骤标题<b>*</b></span>
                  <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
                </label>
                <label>
                  <span>父步骤</span>
                  <select value={editParentId} onChange={(e) => setEditParentId(e.target.value)}>
                    <option value="">直接挂在论文题目下（根步骤）</option>
                    {allSteps
                      .filter((s) => !invalidParentIds.has(s.id))
                      .map((s) => (
                        <option key={s.id} value={s.id}>{s.title}</option>
                      ))}
                  </select>
                </label>
                <label>
                  <span>执行状态</span>
                  <select value={editStatus} onChange={(e) => setEditStatus(e.target.value as StepStatus)}>
                    {STEP_STATUSES.map((s) => <option key={s} value={s}>{stepStatusLabels[s]}</option>)}
                  </select>
                </label>
                <label>
                  <span>可行性评估</span>
                  <select value={editFeasibility} onChange={(e) => setEditFeasibility(e.target.value as StepFeasibility)}>
                    {STEP_FEASIBILITIES.map((f) => <option key={f} value={f}>{stepFeasibilityLabels[f]}</option>)}
                  </select>
                </label>
                <label>
                  <span>推进决策</span>
                  <select value={editDecision} onChange={(e) => setEditDecision(e.target.value as StepDecision)}>
                    {STEP_DECISIONS.map((d) => <option key={d} value={d}>{stepDecisionLabels[d]}</option>)}
                  </select>
                </label>
                <label className="wide">
                  <span>验证目标</span>
                  <input value={editGoal} onChange={(e) => setEditGoal(e.target.value)} />
                </label>
                <label className="wide">
                  <span>实验步骤（Markdown / LaTeX）</span>
                  <textarea rows={5} value={editPlan} onChange={(e) => setEditPlan(e.target.value)} />
                </label>
                <label className="wide">
                  <span>成功判据</span>
                  <input value={editCriteria} onChange={(e) => setEditCriteria(e.target.value)} />
                </label>
                <label className="wide">
                  <span>测试结论（Markdown / LaTeX）</span>
                  <textarea rows={5} value={editResult} onChange={(e) => setEditResult(e.target.value)} />
                </label>
                <label className="wide">
                  <span>可行性理由</span>
                  <textarea rows={2} value={editReason} onChange={(e) => setEditReason(e.target.value)} />
                </label>
                <label className="wide">
                  <span>证据指针（代码路径 / 命令 / Commit）</span>
                  <textarea rows={2} value={editEvidence} onChange={(e) => setEditEvidence(e.target.value)} />
                </label>
                <label className="explore-checkbox-label">
                  <input type="checkbox" checked={editInOutline} onChange={(e) => setEditInOutline(e.target.checked)} />
                  <span>纳入论文主线</span>
                </label>
                <label>
                  <span>论文对应章节</span>
                  <input value={editSection} onChange={(e) => setEditSection(e.target.value)} placeholder="如：4.2 消融实验" />
                </label>
              </div>
              <footer>
                <button type="button" className="button secondary" onClick={() => setEditing(false)}>取消</button>
                <button type="submit" className="button primary" disabled={busy}>{busy ? "保存中…" : "保存步骤"}</button>
              </footer>
            </form>
          ) : step && context ? (
            <div className="explore-drawer-body">
              <section className="explore-control-strip">
                <div className="control-row">
                  <span className="control-label">可行性确认</span>
                  <div className="pill-row">
                    {STEP_FEASIBILITIES.map((f) => (
                      <button
                        key={f}
                        type="button"
                        disabled={busy}
                        className={`feasibility-pill is-${f} clickable ${step.feasibility === f ? "active" : ""}`}
                        onClick={() => quickPatch({ feasibility: f, feasibilityBy: f === "unknown" ? null : "user" })}
                      >
                        {stepFeasibilityLabels[f]}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="control-row">
                  <span className="control-label">分支决策</span>
                  <div className="pill-row">
                    {STEP_DECISIONS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        disabled={busy}
                        className={`decision-pill ${step.decision === d ? "active" : ""}`}
                        onClick={() => quickPatch({ decision: d })}
                      >
                        {stepDecisionLabels[d]}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="control-row outline-row">
                  <label className="explore-checkbox-label">
                    <input
                      type="checkbox"
                      checked={step.inPaperOutline}
                      disabled={busy}
                      onChange={(e) => quickPatch({ inPaperOutline: e.target.checked })}
                    />
                    <BookmarkCheck size={14} />
                    <span>纳入论文主线</span>
                  </label>
                  {step.inPaperOutline && (
                    <input
                      className="outline-section-input"
                      defaultValue={step.outlineSection ?? ""}
                      placeholder="对应论文章节（失焦保存）"
                      onBlur={(e) => {
                        const val = e.target.value.trim() || null;
                        if (val !== (step.outlineSection ?? null)) {
                          void quickPatch({ outlineSection: val });
                        }
                      }}
                    />
                  )}
                </div>
              </section>

              <section className="explore-section">
                <header>
                  <h3>实验方案</h3>
                  <small>创建自 {step.createdBy === "ai" ? "AI" : "人工"} · 更新于 {formatDate(step.updatedAt, true)}</small>
                </header>
                {step.goal && (
                  <div className="explore-kv">
                    <span>验证目标</span>
                    <p>{step.goal}</p>
                  </div>
                )}
                {step.successCriteria && (
                  <div className="explore-kv">
                    <span>成功判据</span>
                    <p>{step.successCriteria}</p>
                  </div>
                )}
                {step.plan ? (
                  <div className="explore-md-box">
                    <MarkdownContent text={step.plan} />
                  </div>
                ) : (
                  <p className="explore-muted">暂无详细实验步骤，可点击右上角编辑或由 AI 补充。</p>
                )}
              </section>

              <section className="explore-section">
                <header>
                  <h3>测试结论与可行性依据</h3>
                  <button
                    type="button"
                    className="button secondary explore-mini-btn"
                    onClick={() => {
                      const hasExisting = Boolean(step.result?.trim());
                      setQuickAppendMode(hasExisting);
                      setQuickResult(hasExisting ? "" : (step.result ?? ""));
                      setQuickFeasibility(step.feasibility === "unknown" ? "high" : step.feasibility);
                      setQuickReason(step.feasibilityReason ?? "");
                      setQuickEvidence(step.evidence ?? "");
                      setResultFormOpen((v) => !v);
                    }}
                  >
                    {step.result ? "追加/更新结论" : "录入测试结论"}
                  </button>
                </header>

                {resultFormOpen && (
                  <form className="explore-quick-result" onSubmit={submitQuickResult}>
                    {Boolean(step.result?.trim()) && (
                      <div className="pill-row" role="group" aria-label="结论写入方式">
                        <button
                          type="button"
                          className={`decision-pill ${quickAppendMode ? "active" : ""}`}
                          onClick={() => {
                            if (!quickAppendMode) {
                              setQuickAppendMode(true);
                              setQuickResult("");
                            }
                          }}
                        >
                          追加到末尾
                        </button>
                        <button
                          type="button"
                          className={`decision-pill ${!quickAppendMode ? "active" : ""}`}
                          onClick={() => {
                            if (quickAppendMode) {
                              setQuickAppendMode(false);
                              setQuickResult(step.result ?? "");
                            }
                          }}
                        >
                          覆盖现有结论
                        </button>
                      </div>
                    )}
                    <label>
                      <span>{quickAppendMode ? "追加测试结论" : "测试结论"}<b>*</b></span>
                      <textarea rows={4} required value={quickResult} onChange={(e) => setQuickResult(e.target.value)} placeholder="指标对比、仿真现象、误差统计…" />
                    </label>
                    <div className="quick-result-grid">
                      <label>
                        <span>可行性判断</span>
                        <select value={quickFeasibility} onChange={(e) => setQuickFeasibility(e.target.value as StepFeasibility)}>
                          {STEP_FEASIBILITIES.map((f) => <option key={f} value={f}>{stepFeasibilityLabels[f]}</option>)}
                        </select>
                      </label>
                      <label>
                        <span>可行性理由</span>
                        <input value={quickReason} onChange={(e) => setQuickReason(e.target.value)} placeholder="为什么判为该等级" />
                      </label>
                    </div>
                    <label>
                      <span>证据指针</span>
                      <input value={quickEvidence} onChange={(e) => setQuickEvidence(e.target.value)} placeholder="脚本路径、命令或 commit hash" />
                    </label>
                    <div className="quick-result-actions">
                      <button type="button" className="button secondary explore-mini-btn" onClick={() => setResultFormOpen(false)}>取消</button>
                      <button type="submit" className="button primary explore-mini-btn" disabled={busy}>保存结论</button>
                    </div>
                  </form>
                )}

                {step.result ? (
                  <div className="explore-md-box result-box">
                    <MarkdownContent text={step.result} />
                  </div>
                ) : (
                  <p className="explore-muted">暂无测试结论。本地 AI 跑完测试后可通过 MCP `record_step_result` 自动回写。</p>
                )}

                {step.feasibilityReason && (
                  <div className="explore-kv">
                    <span>可行性依据</span>
                    <p>{step.feasibilityReason}</p>
                  </div>
                )}
                {step.evidence && (
                  <div className="explore-kv">
                    <span>证据指针</span>
                    <div className="explore-evidence-box">
                      <MarkdownContent text={step.evidence} />
                    </div>
                  </div>
                )}
              </section>

              <section className="explore-section">
                <header>
                  <h3><Paperclip size={15} /> 附件与实验图表 ({context.attachments.length})</h3>
                  <label className="button secondary explore-mini-btn explore-upload-btn">
                    <Upload size={14} />上传文件
                    <input type="file" hidden disabled={busy} onChange={handleFileUpload} />
                  </label>
                </header>

                {imageAttachments.length > 0 && (
                  <div className="explore-image-grid">
                    {imageAttachments.map((img) => (
                      <div className="explore-image-card" key={img.id}>
                        <button type="button" className="explore-thumb-btn" onClick={() => setLightbox(img)}>
                          <img src={img.previewUrl!} alt={img.originalName} />
                        </button>
                        <div className="explore-image-meta">
                          <span title={img.originalName}>{img.label || img.originalName}</span>
                          <div>
                            <a href={img.downloadUrl} aria-label="下载" title="下载"><Download size={13} /></a>
                            <button type="button" onClick={() => removeAttachment(img.id)} aria-label="删除附件" title="删除">
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {otherAttachments.length > 0 && (
                  <div className="attachment-list">
                    {otherAttachments.map((file) => (
                      <div key={file.id}>
                        <span>{file.mimeType.startsWith("image/") ? <ImageIcon size={16} /> : <FileText size={16} />}</span>
                        <div>
                          <strong>{file.label ? `${file.label} · ${file.originalName}` : file.originalName}</strong>
                          <small>{formatBytes(file.size)} · {formatDate(file.createdAt, true)}</small>
                        </div>
                        <a className="icon-button" href={file.downloadUrl} aria-label="下载"><Download size={15} /></a>
                        <button type="button" className="icon-button" onClick={() => removeAttachment(file.id)} aria-label="删除">
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {context.attachments.length === 0 && (
                  <p className="explore-muted">暂无附件。本地 AI 可直接调用 MCP `upload_attachment` 上传波形图、对比图或数据表格。</p>
                )}
              </section>

              <section className="explore-section">
                <header>
                  <h3><GitBranch size={15} /> 下一步并行子步骤 ({context.children.length})</h3>
                  <button type="button" className="button secondary explore-mini-btn" onClick={() => onAddChild(step)}>
                    <Plus size={14} />新增子步骤
                  </button>
                </header>
                {context.children.length > 0 ? (
                  <div className="explore-children-list">
                    {context.children.map((child) => (
                      <button
                        type="button"
                        key={child.id}
                        className="explore-child-row"
                        onClick={() => onSelectStep(child.id)}
                      >
                        <span className={`feasibility-dot is-${child.feasibility}`} />
                        <strong>{child.title}</strong>
                        <span className={`feasibility-pill is-${child.feasibility}`}>{stepFeasibilityLabels[child.feasibility]}</span>
                        <span className={`step-status-pill is-${child.status}`}>{stepStatusLabels[child.status]}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="explore-muted">尚无下游子步骤。若当前方案可行，可点击「新增子步骤」继续拆解。</p>
                )}
              </section>

              <section className="explore-section">
                <header>
                  <h3><Link2 size={15} /> 跨分支 / 关联记录 ({context.links.length})</h3>
                </header>
                {context.links.length > 0 && (
                  <div className="related-list">
                    {context.links.map((link) => (
                      <div key={link.id}>
                        <span><Link2 size={14} /></span>
                        <div>
                          {link.other?.type === "steps" ? (
                            <button type="button" className="link-jump-btn" onClick={() => onSelectStep(link.other!.id)}>
                              {link.other.title}
                            </button>
                          ) : link.other?.path ? (
                            <Link href={link.other.path}>{link.other.title}</Link>
                          ) : (
                            <strong>{link.other?.title ?? "关联记录"}</strong>
                          )}
                          <small>
                            {link.direction === "outgoing" ? "→" : "←"} {crossLinkRelationLabels[link.relation] ?? link.relation}
                          </small>
                        </div>
                        <button type="button" className="icon-button" onClick={() => removeCrossLink(link.id)} aria-label="删除关联">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {linkCandidates.length > 0 && (
                  <form className="explore-add-link-form" onSubmit={addCrossLink}>
                    <select value={linkRelation} onChange={(e) => setLinkRelation(e.target.value)}>
                      {CROSS_LINK_RELATIONS.map(([val, label]) => (
                        <option key={val} value={val}>{label}</option>
                      ))}
                    </select>
                    <select value={linkTargetId} onChange={(e) => setLinkTargetId(e.target.value)}>
                      <option value="">选择同题目下的另一分支步骤…</option>
                      {linkCandidates.map((s) => (
                        <option key={s.id} value={s.id}>{s.title}</option>
                      ))}
                    </select>
                    <button type="submit" className="button secondary explore-mini-btn" disabled={!linkTargetId || busy}>
                      添加关联
                    </button>
                  </form>
                )}
              </section>

              {context.revisions.length > 0 && (
                <details className="explore-revisions">
                  <summary>修改历史 ({context.revisions.length})</summary>
                  <ul>
                    {context.revisions.map((rev) => {
                      const expanded = selectedRevisionId === rev.id;
                      let snap: Record<string, unknown> | null = null;
                      if (expanded) {
                        try {
                          snap = JSON.parse(rev.snapshot) as Record<string, unknown>;
                        } catch {
                          snap = null;
                        }
                      }
                      return (
                        <li key={rev.id} className="explore-revision-item">
                          <div className="explore-revision-row">
                            <span>{rev.actor === "mcp" ? "MCP / AI" : "网页用户"}</span>
                            <time>{formatDate(rev.createdAt, true)}</time>
                            <button
                              type="button"
                              className="button ghost explore-mini-btn"
                              onClick={() => setSelectedRevisionId(expanded ? null : rev.id)}
                            >
                              <History size={13} />{expanded ? "收起" : "查看"}
                            </button>
                          </div>
                          {expanded && snap && (
                            <div className="explore-revision-preview">
                              <p><strong>标题：</strong>{String(snap.title ?? "—")}</p>
                              <p>
                                <strong>状态/可行性：</strong>
                                {stepStatusLabels[(snap.status as StepStatus) ?? "todo"] ?? String(snap.status ?? "—")} · {stepFeasibilityLabels[(snap.feasibility as StepFeasibility) ?? "unknown"] ?? String(snap.feasibility ?? "—")}
                              </p>
                              {Boolean(snap.result) && (
                                <p><strong>结论摘要：</strong>{String(snap.result).slice(0, 180)}</p>
                              )}
                              <button
                                type="button"
                                className="button secondary explore-mini-btn"
                                disabled={busy}
                                onClick={() => void restoreStepRev(rev.id)}
                              >
                                <RotateCcw size={13} />回滚到此版本
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </details>
              )}
            </div>
          ) : null}
        </aside>
      </div>

      {lightbox && lightbox.previewUrl && (
        <div
          className="command-overlay explore-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onMouseDown={(e) => e.target === e.currentTarget && setLightbox(null)}
        >
          <div className="explore-lightbox-card">
            <header>
              <strong>{lightbox.label || lightbox.originalName}</strong>
              <div>
                <a className="button secondary explore-mini-btn" href={lightbox.downloadUrl}>
                  <Download size={14} />下载原图
                </a>
                <button type="button" className="icon-button" onClick={() => setLightbox(null)} aria-label="关闭预览">
                  <X size={18} />
                </button>
              </div>
            </header>
            <img src={lightbox.previewUrl} alt={lightbox.originalName} />
          </div>
        </div>
      )}
    </>
  );
}
