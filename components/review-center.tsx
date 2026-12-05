"use client";

import Link from "next/link";
import { Activity, ArrowUpRight, BookOpenText, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, FlaskConical, History, Lightbulb, ListTodo, Save, TestTube2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch, formatDate } from "@/lib/client-api";
import { getStatusLabel, moduleLabels, taskPriorityLabel } from "@/lib/module-config";
import { PageHeader } from "@/components/page-header";
import { MarkdownContent } from "@/components/markdown-content";

type Row = Record<string, unknown>;
type HistoryItem = { id: string; period_start: string; period_end: string; preview: string; updated_at: string };
type ReviewData = {
  start: string;
  end: string;
  prevStart: string;
  nextStart: string;
  isCurrentWeek: boolean;
  today: string;
  timezone: string;
  counts: { tasksCompleted: number; questionsCreated: number; experimentsCreated: number; runsCreated: number; findingsCreated: number; literatureAdded: number };
  recentFindings: Row[];
  completedTasks: Row[];
  activity: Row[];
  review: Row | null;
  staleProjects: Row[];
  history: HistoryItem[];
};

export function ReviewCenter({ initialData }: { initialData: ReviewData }) {
  const [data, setData] = useState<ReviewData>(initialData);
  const [reflection, setReflection] = useState(String(initialData.review?.reflection ?? ""));
  const [nextFocus, setNextFocus] = useState(String(initialData.review?.next_focus ?? ""));
  const [busy, setBusy] = useState(false);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    setData(initialData);
    setReflection(String(initialData.review?.reflection ?? ""));
    setNextFocus(String(initialData.review?.next_focus ?? ""));
  }, [initialData]);

  async function switchWeek(weekStart?: string) {
    setLoadingWeek(true);
    setError("");
    setSaved(false);
    try {
      const url = weekStart ? `/api/reviews?week=${encodeURIComponent(weekStart)}` : "/api/reviews";
      const next = await apiFetch<ReviewData>(url);
      setData(next);
      setReflection(String(next.review?.reflection ?? ""));
      setNextFocus(String(next.review?.next_focus ?? ""));
      const browserUrl = next.isCurrentWeek ? "/reviews" : `/reviews?week=${encodeURIComponent(next.start)}`;
      window.history.replaceState(null, "", browserUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载指定周复盘失败");
    } finally {
      setLoadingWeek(false);
    }
  }

  async function save() {
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      await apiFetch("/api/reviews", {
        method: "PUT",
        body: JSON.stringify({
          periodStart: data.start,
          periodEnd: data.end,
          reflection: reflection || null,
          nextFocus: nextFocus || null,
        }),
      });
      const refreshed = await apiFetch<ReviewData>(`/api/reviews?week=${encodeURIComponent(data.start)}`);
      setData(refreshed);
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存复盘失败");
    } finally {
      setBusy(false);
    }
  }

  const metrics = [
    ["完成任务", data.counts.tasksCompleted, ListTodo],
    ["研究问题", data.counts.questionsCreated, Lightbulb],
    ["实验设计", data.counts.experimentsCreated, TestTube2],
    ["实验运行", data.counts.runsCreated, Activity],
    ["研究发现", data.counts.findingsCreated, FlaskConical],
    ["新增文献", data.counts.literatureAdded, BookOpenText],
  ] as const;

  return (
    <div className="review-page">
      <PageHeader
        title="复盘中心"
        description={`${data.isCurrentWeek ? "本周" : "历史周"} ${formatDate(data.start)} 至 ${formatDate(data.end)} · 自动汇总进展，再决定下一阶段往哪里用力。`}
        actions={
          <>
            <button type="button" className="button secondary" disabled={loadingWeek} onClick={() => void switchWeek(data.prevStart)}>
              <ChevronLeft size={15} />上一周
            </button>
            {!data.isCurrentWeek && (
              <>
                <button type="button" className="button secondary" disabled={loadingWeek} onClick={() => void switchWeek(data.nextStart)}>
                  下一周<ChevronRight size={15} />
                </button>
                <button type="button" className="button secondary" disabled={loadingWeek} onClick={() => void switchWeek()}>
                  <CalendarDays size={15} />回到本周
                </button>
              </>
            )}
            <button type="button" className="button primary" onClick={() => void save()} disabled={busy || loadingWeek}>
              <Save size={16} />{busy ? "正在保存…" : "保存该周复盘"}
            </button>
          </>
        }
      />

      {error && <p className="form-error settings-error" role="alert">{error}</p>}
      {saved && <div className="review-saved"><Check size={15} />已保存</div>}

      {data.history.length > 0 && (
        <div className="review-history" aria-label="历史周复盘记录">
          <span><History size={14} />历史存档：</span>
          <div className="review-history-chips">
            {data.history.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={loadingWeek}
                className={`button ${item.period_start === data.start ? "primary" : "secondary"}`}
                onClick={() => void switchWeek(item.period_start)}
                title={item.preview || `${item.period_start} ~ ${item.period_end}`}
              >
                {formatDate(item.period_start)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="review-metrics">
        {metrics.map(([label, value, Icon]) => (
          <div key={label}>
            <span><Icon size={17} /></span>
            <strong>{value}</strong>
            <small>{label}</small>
          </div>
        ))}
      </div>

      <div className="review-grid">
        <section className="review-panel">
          <header><div><h2>该周完成</h2><p>已完成任务与产生的研究发现</p></div></header>
          <div className="review-subsection">
            <h3>完成任务</h3>
            {data.completedTasks.length ? (
              <div className="review-list">
                {data.completedTasks.map((t) => {
                  const priority = String(t.priority ?? "medium");
                  const entityType = t.entity_type ? String(t.entity_type) : "";
                  const entityId = t.entity_id ? String(t.entity_id) : "";
                  const entityTitle = t.entityTitle ? String(t.entityTitle) : "";
                  return (
                    <div key={String(t.id)}>
                      <CheckCircle2 size={15} />
                      <div>
                        <strong>{String(t.title)}</strong>
                        <span>
                          {formatDate(String(t.completed_at ?? ""), true)} · 优先级：{taskPriorityLabel[priority] ?? priority}
                          {entityType && entityId && (
                            <> · <Link className="detail-relation-link" href={`/${entityType}/${entityId}`}>{moduleLabels[entityType] ?? entityType}{entityTitle ? ` · ${entityTitle}` : ""}</Link></>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="review-empty">该周还没有完成任务。</p>
            )}
          </div>
          <div className="review-subsection">
            <h3>研究发现</h3>
            {data.recentFindings.length ? (
              <div className="review-list">
                {data.recentFindings.map((f) => (
                  <Link href={"/findings/" + String(f.id)} key={String(f.id)}>
                    <FlaskConical size={15} />
                    <div>
                      <strong>{String(f.title)}</strong>
                      <span>{getStatusLabel("findings", String(f.status ?? "candidate"))} · 置信度 {String(f.confidence ?? 50)}%</span>
                    </div>
                    <ArrowUpRight size={14} />
                  </Link>
                ))}
              </div>
            ) : (
              <p className="review-empty">该周还没有新增研究发现。</p>
            )}
          </div>
        </section>

        <section className="review-panel">
          <header><div><h2>需要关注</h2><p>长期未更新的在研项目</p></div><Link href="/projects">项目管理</Link></header>
          {data.staleProjects.length ? (
            <div className="review-stale">
              {data.staleProjects.map((p) => (
                <Link href={"/projects/" + String(p.id)} key={String(p.id)}>
                  <TriangleAlert size={15} />
                  <div>
                    <strong>{String(p.title)}</strong>
                    <span>{String(p.progress ?? 0)}% · 最后更新 {formatDate(String(p.updated_at), true)}</span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="review-empty-block"><CheckCircle2 size={22} /><p>没有超过 14 天未更新的在研项目。</p></div>
          )}
        </section>
      </div>

      <section className="review-write-wrap">
        <div className="review-mode-tabs">
          <span>复盘记录支持 Markdown 与 LaTeX（`$...$` / `$$...$$`）</span>
          <button type="button" className="button ghost" onClick={() => setPreviewMode((v) => !v)}>
            {previewMode ? "切换为编辑" : "切换为预览"}
          </button>
        </div>
        <section className="review-write">
          <div>
            <label>
              <span>本周复盘</span>
              <small>哪些工作真正产生了进展？哪里出现了偏差、阻塞或新的认识？</small>
              {previewMode ? (
                <div className="md-preview-box">
                  {reflection.trim() ? <MarkdownContent text={reflection} /> : <span className="subtle-empty">暂无复盘正文</span>}
                </div>
              ) : (
                <textarea rows={8} value={reflection} onChange={(e) => setReflection(e.target.value)} placeholder="记录该周最重要的进展、问题与判断…" />
              )}
            </label>
          </div>
          <div>
            <label>
              <span>下周重点</span>
              <small>尽量只写 1 到 3 个真正重要的推进目标。</small>
              {previewMode ? (
                <div className="md-preview-box">
                  {nextFocus.trim() ? <MarkdownContent text={nextFocus} /> : <span className="subtle-empty">暂无下周重点</span>}
                </div>
              ) : (
                <textarea rows={8} value={nextFocus} onChange={(e) => setNextFocus(e.target.value)} placeholder="例如：完成 DSOGI 三类模型统一验证；提交返修稿；补充一组 HIL 工况…" />
              )}
            </label>
          </div>
        </section>
      </section>

      <section className="review-activity">
        <header><h2>该周活动轨迹</h2><p>最近操作用于帮助你回忆这一周发生过什么。</p></header>
        <div>
          {data.activity.length ? data.activity.slice(0, 12).map((a) => (
            <div key={String(a.id)}><Activity size={14} /><span>{String(a.summary)}</span><time>{formatDate(String(a.created_at), true)}</time></div>
          )) : <p className="review-empty">该周还没有活动记录。</p>}
        </div>
      </section>
    </div>
  );
}
