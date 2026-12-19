"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Archive, ArchiveRestore, CalendarDays, Check, CheckCircle2, Circle, Clock3, Flag, ListFilter, Milestone, Pencil, Plus, RefreshCw, Search, ShieldAlert, Trash2, X } from "lucide-react";
import { apiFetch, formatDate, todayInAppTimeZone } from "@/lib/client-api";
import { moduleLabels, modules, taskPriorityLabel } from "@/lib/module-config";
import type { TaskItem } from "@/lib/task-data";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";

const columns = [["todo", "待开始", Circle], ["doing", "进行中", Clock3], ["blocked", "受阻", Flag], ["done", "已完成", CheckCircle2]] as const;
const emptyForm = { title: "", kind: "task", status: "todo", priority: "medium", dueAt: "", progress: "0", entityType: "", entityId: "", notes: "" };

function taskEntityHref(entityType: string, entityId: string) {
  if (entityType === "topics") return `/explore?topicId=${entityId}`;
  if (entityType === "steps") return `/explore?stepId=${entityId}`;
  return `/${entityType}/${entityId}`;
}

export function TasksView({ initialTasks }: { initialTasks: TaskItem[] }) {
  const [tasks, setTasks] = useState<TaskItem[]>(initialTasks);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [query, setQuery] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [relations, setRelations] = useState<Record<string, Record<string, unknown>[]>>({});
  const [relationsLoading, setRelationsLoading] = useState<Record<string, boolean>>({});
  const relationsLoaded = useRef<Set<string>>(new Set());

  const load = useCallback((filterOverdue = overdueOnly, archivedMode = showArchived) => {
    setLoading(true);
    setLoadError("");
    const params = new URLSearchParams();
    if (filterOverdue && !archivedMode) params.set("filter", "overdue");
    if (archivedMode) params.set("archived", "true");
    const queryStr = params.toString() ? `?${params.toString()}` : "";
    apiFetch<{ items: TaskItem[] }>(`/api/tasks${queryStr}`)
      .then((data) => {
        setTasks(data.items);
        setLoading(false);
      })
      .catch((e) => {
        setLoadError(e instanceof Error ? e.message : "任务加载失败");
        setLoading(false);
      });
  }, [overdueOnly, showArchived]);

  const ensureRelations = useCallback((entityType: string) => {
    if (!entityType || entityType === "steps" || relationsLoaded.current.has(entityType)) return;
    relationsLoaded.current.add(entityType);
    setRelationsLoading((prev) => ({ ...prev, [entityType]: true }));
    const endpoint = entityType === "topics" ? "/api/explore/topics" : `/api/records/${entityType}?limit=200`;
    apiFetch<{ items: Record<string, unknown>[] }>(endpoint)
      .then((data) => setRelations((prev) => ({ ...prev, [entityType]: data.items })))
      .catch(() => {
        relationsLoaded.current.delete(entityType);
        setRelations((prev) => ({ ...prev, [entityType]: [] }));
      })
      .finally(() => setRelationsLoading((prev) => ({ ...prev, [entityType]: false })));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialOverdue = params.get("filter") === "overdue";
    if (initialOverdue) {
      setOverdueOnly(true);
      load(true);
    }
    if (params.get("new") === "1") {
      setEditing(null);
      setForm(emptyForm);
      setOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open || !form.entityType) return;
    ensureRelations(form.entityType);
  }, [open, form.entityType, ensureRelations]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const filtered = useMemo(
    () => tasks.filter((task) => !query || task.title.toLowerCase().includes(query.toLowerCase())),
    [tasks, query],
  );

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setFormError("");
    setOpen(true);
  }

  function openEdit(task: TaskItem) {
    setEditing(task);
    setForm({
      title: task.title,
      kind: String(task.kind ?? "task"),
      status: task.status,
      priority: task.priority,
      dueAt: task.due_at ? String(task.due_at) : "",
      progress: String(task.progress ?? 0),
      entityType: task.entity_type ? String(task.entity_type) : "",
      entityId: task.entity_id ? String(task.entity_id) : "",
      notes: task.notes ? String(task.notes) : "",
    });
    setFormError("");
    setOpen(true);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      const payload = {
        ...form,
        dueAt: form.dueAt || null,
        progress: Number(form.progress),
        entityType: form.entityType || null,
        entityId: form.entityId || null,
      };
      await apiFetch(editing ? `/api/tasks/${editing.id}` : "/api/tasks", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      setOpen(false);
      setEditing(null);
      setForm(emptyForm);
      load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function move(task: TaskItem, status: string) {
    setActionError("");
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "更新任务状态失败");
    }
  }

  async function remove(task: TaskItem) {
    if (!confirm(`删除任务“${task.title}”？`)) return;
    setActionError("");
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "删除任务失败");
    }
  }

  async function toggleArchiveTask(task: TaskItem, nextArchived: boolean) {
    setActionError("");
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ archived: nextArchived }) });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "归档操作失败");
    }
  }

  async function archiveDoneTasks() {
    const doneTasks = tasks.filter((task) => task.status === "done");
    if (!doneTasks.length) return;
    if (!confirm(`确定归档当前可见的 ${doneTasks.length} 项已完成任务？`)) return;
    setActionError("");
    try {
      await Promise.all(
        doneTasks.map((task) => apiFetch(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ archived: true }) })),
      );
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "批量归档已完成任务失败");
    }
  }

  function toggleOverdue() {
    const next = !overdueOnly;
    setOverdueOnly(next);
    load(next, showArchived);
  }

  function toggleShowArchived() {
    const next = !showArchived;
    setShowArchived(next);
    if (next) setOverdueOnly(false);
    load(false, next);
  }

  const today = todayInAppTimeZone();

  if (loadError) {
    return (
      <div className="load-error">
        <ShieldAlert size={28} />
        <h2>任务中心加载失败</h2>
        <p>{loadError}</p>
        <button className="button secondary" onClick={() => load()}><RefreshCw size={16} />重试</button>
      </div>
    );
  }

  return (
    <div className="tasks-page">
      <PageHeader
        title="任务中心"
        description="所有项目、成果和成长计划的行动项集中在这里。"
        actions={<button className="button primary" onClick={openCreate}><Plus size={16} />新建任务</button>}
      />
      <div className="task-toolbar">
        <div className="list-toolbar">
          <div className="filter-search"><Search size={17} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索任务…" /></div>
          {!showArchived && (
            <button className={`button toggle ${overdueOnly ? "active" : ""}`} onClick={toggleOverdue}>
              <AlertTriangle size={15} />仅看逾期
            </button>
          )}
          <button className={`button toggle ${showArchived ? "active" : ""}`} onClick={toggleShowArchived}>
            {showArchived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
            {showArchived ? "查看当前" : "已归档"}
          </button>
          {!showArchived && tasks.some((t) => t.status === "done") && (
            <button className="button secondary" onClick={() => void archiveDoneTasks()}>
              <Archive size={15} />归档已完成
            </button>
          )}
        </div>
        <span><ListFilter size={16} />{showArchived ? `已归档 ${filtered.length} 项` : `${filtered.filter((task) => task.status !== "done").length} 项待推进`}</span>
      </div>

      {actionError && <p className="form-error settings-error" role="alert">{actionError}</p>}

      {loading ? (
        <div className="kanban-skeleton"><span /><span /><span /><span /></div>
      ) : tasks.length ? (
        <div className="task-board">
          {columns.map(([status, label, Icon]) => {
            const list = filtered.filter((task) => task.status === status);
            return (
              <section className={`task-column column-${status}`} key={status}>
                <header><div><Icon size={17} /><h2>{label}</h2></div><span>{list.length}</span></header>
                <div>
                  {list.map((task) => {
                    const due = task.due_at ? String(task.due_at) : "";
                    const entityType = task.entity_type ? String(task.entity_type) : "";
                    const entityId = task.entity_id ? String(task.entity_id) : "";
                    const notes = task.notes ? String(task.notes) : "";
                    const overdue = status !== "done" && Boolean(due && due < today);
                    return (
                      <article className="task-card" key={task.id}>
                        <div className="task-card-top">
                          <span className={`priority-chip priority-${task.priority}`}>{taskPriorityLabel[task.priority] ?? task.priority}</span>
                          {task.kind === "milestone" && <span className="kind-chip"><Milestone size={13} />里程碑</span>}
                          <div className="task-card-icons">
                            <button className="icon-button" onClick={() => openEdit(task)} aria-label="编辑任务"><Pencil size={13} /></button>
                            <button
                              className="icon-button"
                              onClick={() => void toggleArchiveTask(task, !showArchived)}
                              aria-label={showArchived ? "恢复任务" : "归档任务"}
                              title={showArchived ? "恢复任务" : "归档任务"}
                            >
                              {showArchived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                            </button>
                            <button className="icon-button danger" onClick={() => remove(task)} aria-label="删除任务"><Trash2 size={14} /></button>
                          </div>
                        </div>
                        <h3>{task.title}</h3>
                        {Boolean(notes) && <p>{notes}</p>}
                        <div className="task-card-meta">
                          <span className={overdue ? "overdue" : ""}><CalendarDays size={14} />{due ? formatDate(due) : "未设日期"}</span>
                          {entityType && entityId ? (
                            <Link className="task-entity-link" href={taskEntityHref(entityType, entityId)}>
                              {moduleLabels[entityType] ?? entityType}{task.entityTitle ? ` · ${task.entityTitle}` : ""}
                            </Link>
                          ) : (
                            <span>独立任务</span>
                          )}
                        </div>
                        <div className="task-card-actions">
                          {status !== "done" ? (
                            <button onClick={() => move(task, status === "todo" ? "doing" : "done")}><Check size={14} />{status === "todo" ? "开始" : "完成"}</button>
                          ) : (
                            <button onClick={() => move(task, "todo")}>重新打开</button>
                          )}
                          {status !== "blocked" && status !== "done" && <button onClick={() => move(task, "blocked")}>标记受阻</button>}
                        </div>
                      </article>
                    );
                  })}
                  {!list.length && <p className="column-empty">暂无任务</p>}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={CheckCircle2}
          title={overdueOnly ? "当前没有逾期任务" : "还没有任务"}
          description={overdueOnly ? "所有已设截止日期的任务都在可控范围内。" : "建立第一项行动，或从项目和论文详情中添加关联任务。"}
          action={overdueOnly
            ? <button className="button secondary" onClick={toggleOverdue}>查看全部任务</button>
            : <button className="button primary" onClick={openCreate}><Plus size={16} />新建任务</button>}
        />
      )}

      {open && (
        <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <section className="sheet-panel task-sheet" role="dialog" aria-modal="true" aria-label={editing ? "编辑任务" : "新建任务"}>
            <header>
              <div><h2>{editing ? "编辑任务" : "新建任务"}</h2><p>把下一步行动写得具体、可完成。</p></div>
              <button className="icon-button" onClick={() => setOpen(false)} aria-label="关闭"><X size={20} /></button>
            </header>
            <form onSubmit={save}>
              <div className="form-grid">
                <label className="wide"><span>任务名称<b>*</b></span><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus placeholder="例如：完成暂态仿真工况检查" /></label>
                <label><span>类型</span><select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="task">任务</option><option value="milestone">里程碑</option></select></label>
                <label><span>状态</span><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="todo">待开始</option><option value="doing">进行中</option><option value="blocked">受阻</option><option value="done">已完成</option></select></label>
                <label><span>优先级</span><select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}><option value="low">低</option><option value="medium">中</option><option value="high">高</option><option value="urgent">紧急</option></select></label>
                <label><span>截止日期</span><input type="date" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></label>
                <label><span>当前进度 (%)</span><input type="number" min="0" max="100" value={form.progress} onChange={(e) => setForm({ ...form, progress: e.target.value })} /></label>
                <label>
                  <span>关联类型</span>
                  <select value={form.entityType} onChange={(e) => setForm({ ...form, entityType: e.target.value, entityId: "" })}>
                    <option value="">独立任务</option>
                    {Object.values(modules).map((module) => <option key={module.type} value={module.type}>{module.singular}</option>)}
                    <option value="topics">论文题目</option>
                    {form.entityType === "steps" && <option value="steps">研究步骤</option>}
                  </select>
                </label>
                <label className="wide">
                  <span>关联记录</span>
                  <select value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })} disabled={!form.entityType || form.entityType === "steps"}>
                    <option value="">{form.entityType && relationsLoading[form.entityType] ? "正在加载…" : form.entityType === "steps" ? (editing?.entityTitle ? String(editing.entityTitle) : "已关联研究步骤") : "请选择"}</option>
                    {(relations[form.entityType] ?? []).map((item) => <option key={String(item.id)} value={String(item.id)}>{String(item.title)}</option>)}
                  </select>
                </label>
                <label className="wide"><span>说明</span><textarea rows={4} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
              </div>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <footer>
                <button type="button" className="button ghost" onClick={() => setOpen(false)}>取消</button>
                <button className="button primary" disabled={busy}>{busy ? "正在保存…" : "保存任务"}</button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
