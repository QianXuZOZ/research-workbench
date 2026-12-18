"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import {
  TOPIC_STATUSES,
  topicStatusLabels,
  type ResearchStep,
  type ResearchTopic,
  type TopicStatus,
} from "@/lib/explore-types";

interface OptionItem {
  id: string;
  title: string;
}

export function TopicFormDialog({
  open,
  topic,
  onClose,
  onSaved,
}: {
  open: boolean;
  topic?: ResearchTopic | null;
  onClose: () => void;
  onSaved: (saved: ResearchTopic) => void;
}) {
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<TopicStatus>("exploring");
  const [targetVenue, setTargetVenue] = useState("");
  const [summary, setSummary] = useState("");
  const [background, setBackground] = useState("");
  const [keywords, setKeywords] = useState("");
  const [notes, setNotes] = useState("");
  const [linkedPaperId, setLinkedPaperId] = useState("");
  const [linkedProjectId, setLinkedProjectId] = useState("");
  const [papers, setPapers] = useState<OptionItem[]>([]);
  const [projects, setProjects] = useState<OptionItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle(topic?.title ?? "");
    setStatus(topic?.status ?? "exploring");
    setTargetVenue(topic?.targetVenue ?? "");
    setSummary(topic?.summary ?? "");
    setBackground(topic?.background ?? "");
    setKeywords(topic?.keywords ?? "");
    setNotes(topic?.notes ?? "");
    setLinkedPaperId(topic?.linkedPaperId ?? "");
    setLinkedProjectId(topic?.linkedProjectId ?? "");
    setError("");

    let cancelled = false;
    Promise.all([
      apiFetch<{ items: OptionItem[] }>("/api/records/papers?limit=100").catch(() => ({ items: [] })),
      apiFetch<{ items: OptionItem[] }>("/api/records/projects?limit=100").catch(() => ({ items: [] })),
    ]).then(([paperData, projectData]) => {
      if (cancelled) return;
      setPapers(paperData.items ?? []);
      setProjects(projectData.items ?? []);
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, topic, onClose]);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const payload = {
      title,
      status,
      targetVenue: targetVenue || null,
      summary: summary || null,
      background: background || null,
      keywords: keywords || null,
      notes: notes || null,
      linkedPaperId: linkedPaperId || null,
      linkedProjectId: linkedProjectId || null,
    };
    try {
      const res = topic
        ? await apiFetch<{ item: ResearchTopic }>(`/api/explore/topics/${topic.id}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await apiFetch<{ item: ResearchTopic }>("/api/explore/topics", {
            method: "POST",
            body: JSON.stringify(payload),
          });
      onSaved(res.item);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="sheet-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={topic ? "编辑论文探索题目" : "新建论文探索题目"}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section className="sheet-panel">
        <header>
          <div>
            <h2>{topic ? "编辑论文题目" : "新建论文题目"}</h2>
            <p>围绕单一论文命题搭建可并行展开、带可行性判断的探索树。</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </header>
        <form onSubmit={submit}>
          <div className="form-grid">
            <label className="wide">
              <span>论文题目<b>*</b></span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="例如：面向高比例新能源电网的构网型变流器暂态同步稳定控制"
              />
            </label>
            <label>
              <span>探索状态</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as TopicStatus)}>
                {TOPIC_STATUSES.map((s) => (
                  <option key={s} value={s}>{topicStatusLabels[s]}</option>
                ))}
              </select>
            </label>
            <label>
              <span>目标期刊 / 会议</span>
              <input
                value={targetVenue}
                onChange={(e) => setTargetVenue(e.target.value)}
                placeholder="如：IEEE TPWRS / 中国电机工程学报"
              />
            </label>
            <label>
              <span>关联论文成果（可选）</span>
              <select value={linkedPaperId} onChange={(e) => setLinkedPaperId(e.target.value)}>
                <option value="">暂不关联</option>
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </label>
            <label>
              <span>关联科研项目（可选）</span>
              <select value={linkedProjectId} onChange={(e) => setLinkedProjectId(e.target.value)}>
                <option value="">暂不关联</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </label>
            <label className="wide">
              <span>核心思路摘要</span>
              <textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="一句话说明打算解决的核心科学问题与拟验证路线…" />
            </label>
            <label className="wide">
              <span>研究背景与约束条件（支持 Markdown / LaTeX）</span>
              <textarea rows={4} value={background} onChange={(e) => setBackground(e.target.value)} placeholder="已知痛点、边界假设、仿真平台与评判基准…" />
            </label>
            <label className="wide">
              <span>关键词</span>
              <input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="使用分号分隔" />
            </label>
            <label className="wide">
              <span>备忘</span>
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
            {error && <p className="form-error wide">{error}</p>}
          </div>
          <footer>
            <button type="button" className="button secondary" onClick={onClose}>取消</button>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "正在保存…" : topic ? "保存修改" : "创建题目"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

interface DraftStep {
  key: string;
  title: string;
  goal: string;
  plan: string;
  successCriteria: string;
}

function makeDraftStep(): DraftStep {
  return { key: crypto.randomUUID(), title: "", goal: "", plan: "", successCriteria: "" };
}

export function AddStepsDialog({
  open,
  topicId,
  parentStep,
  onClose,
  onCreated,
}: {
  open: boolean;
  topicId: string;
  parentStep: ResearchStep | null;
  onClose: () => void;
  onCreated: (items: ResearchStep[]) => void;
}) {
  const [rows, setRows] = useState<DraftStep[]>([makeDraftStep()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setRows([makeDraftStep()]);
    setError("");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  function updateRow(key: string, patch: Partial<DraftStep>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function removeRow(key: string) {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.key !== key) : prev));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = rows
      .map((r) => ({
        title: r.title.trim(),
        goal: r.goal.trim() || null,
        plan: r.plan.trim() || null,
        successCriteria: r.successCriteria.trim() || null,
      }))
      .filter((r) => r.title.length > 0);

    if (cleaned.length === 0) {
      setError("请至少填写一个研究步骤标题");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const res = await apiFetch<{ items: ResearchStep[] }>("/api/explore/steps", {
        method: "POST",
        body: JSON.stringify({
          topicId,
          parentStepId: parentStep?.id ?? null,
          steps: cleaned,
        }),
      });
      onCreated(res.items);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="sheet-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="新增并行研究步骤"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section className="sheet-panel explore-drawer">
        <header>
          <div>
            <h2>{parentStep ? "新增并行子步骤" : "新增根研究步骤"}</h2>
            <p>
              {parentStep
                ? `挂载在「${parentStep.title}」之下，可一次添加多个并行路线。`
                : "直接挂在当前论文题目下，支持一次创建多个并行探索分支。"}
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </header>
        <form onSubmit={submit}>
          <div className="explore-draft-list">
            {rows.map((row, idx) => (
              <div className="explore-draft-card" key={row.key}>
                <div className="explore-draft-head">
                  <strong>并行路线 #{idx + 1}</strong>
                  {rows.length > 1 && (
                    <button type="button" className="icon-button" onClick={() => removeRow(row.key)} aria-label="移除路线">
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
                <label>
                  <span>步骤标题<b>*</b></span>
                  <input
                    value={row.title}
                    onChange={(e) => updateRow(row.key, { title: e.target.value })}
                    required={idx === 0}
                    placeholder="例如：构建虚拟阻尼自适应控制策略并做小信号扫参"
                  />
                </label>
                <label>
                  <span>验证目标 / 子假设</span>
                  <input
                    value={row.goal}
                    onChange={(e) => updateRow(row.key, { goal: e.target.value })}
                    placeholder="这一步要回答或验证什么核心问题"
                  />
                </label>
                <label>
                  <span>实验步骤（支持 Markdown / LaTeX）</span>
                  <textarea
                    rows={3}
                    value={row.plan}
                    onChange={(e) => updateRow(row.key, { plan: e.target.value })}
                    placeholder="仿真模型、参数设置、对比基准与测试脚本说明…"
                  />
                </label>
                <label>
                  <span>成功判据</span>
                  <input
                    value={row.successCriteria}
                    onChange={(e) => updateRow(row.key, { successCriteria: e.target.value })}
                    placeholder="例如：超调量 < 5%，故障恢复时间 < 0.2 s"
                  />
                </label>
              </div>
            ))}
            <button
              type="button"
              className="button secondary"
              onClick={() => setRows((prev) => [...prev, makeDraftStep()])}
            >
              <Plus size={15} /> 再加一个并行步骤
            </button>
            {error && <p className="form-error">{error}</p>}
          </div>
          <footer>
            <button type="button" className="button secondary" onClick={onClose}>取消</button>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "正在创建…" : `创建 ${rows.filter((r) => r.title.trim()).length || 1} 个步骤`}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
