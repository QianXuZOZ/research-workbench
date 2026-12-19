"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ArrowLeft, Check, CheckSquare2, Download, Eye, FileArchive, GitCompareArrows, History, Link2, LoaderCircle, Paperclip, Pencil, Plus, RotateCcw, Tag, Trash2, UploadCloud, X } from "lucide-react";
import { apiFetch, formatBytes, formatDate } from "@/lib/client-api";
import { FieldConfig, ModuleConfig, getStatusLabel, moduleLabels, modules, taskPriorityLabel } from "@/lib/module-config";
import { MarkdownContent } from "@/components/markdown-content";
import { RunsCompareModal } from "@/components/runs-compare-modal";

type Revision = { id: string; actor: string; snapshot: string; createdAt: string };
type ParentSummary = { id: string; type: string; title: string };
type Attachment = { id: string; originalName: string; mimeType: string; size: number; label: string | null; createdAt: string };
type Detail = {
  item: Record<string, unknown>;
  tasks: Record<string, unknown>[];
  revisions: Revision[];
  attachments: Attachment[];
  links: Record<string, unknown>[];
  parentSummaries?: Record<string, ParentSummary>;
  experimentRuns?: Record<string, unknown>[];
};

const PREVIEWABLE_MIMES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

export function RecordDetail({ config, id, initialData }: { config: ModuleConfig; id: string; initialData: Detail }) {
  const router = useRouter();
  const [data, setData] = useState<Detail | null>(initialData);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [linkType, setLinkType] = useState(config.type === "projects" ? "papers" : "projects");
  const [linkSearch, setLinkSearch] = useState("");
  const [linkOptions, setLinkOptions] = useState<Record<string, unknown>[]>([]);
  const [linkId, setLinkId] = useState("");
  const [tags, setTags] = useState<{ id: string; name: string; color: string }[]>([]);
  const [tagInput, setTagInput] = useState("");

  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [formPreviewMode, setFormPreviewMode] = useState(false);
  const [relationOptions, setRelationOptions] = useState<Record<string, Record<string, unknown>[]>>({});
  const [selectedRevision, setSelectedRevision] = useState<Revision | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<Attachment | null>(null);
  const [compareRunsOpen, setCompareRunsOpen] = useState(false);

  const relationFields = useMemo(() => config.fields.filter((field) => field.relation), [config.fields]);

  const load = useCallback(() => {
    apiFetch<Detail>(`/api/records/${config.type}/${id}`)
      .then((next) => {
        setData(next);
        setError("");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "加载失败"));
  }, [config.type, id]);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({ limit: "100" });
    if (linkSearch.trim()) qs.set("q", linkSearch.trim());
    const timer = window.setTimeout(() => {
      apiFetch<{ items: Record<string, unknown>[] }>(`/api/records/${linkType}?${qs.toString()}`)
        .then((result) => {
          if (!cancelled) {
            setLinkOptions(result.items.filter((item) => String(item.id) !== id));
          }
        })
        .catch(() => { if (!cancelled) setLinkOptions([]); });
    }, linkSearch.trim() ? 180 : 120);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [linkType, linkSearch, id]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ items: { id: string; name: string; color: string }[] }>(`/api/tags?entityType=${encodeURIComponent(config.type)}&entityId=${encodeURIComponent(id)}`)
      .then((res) => { if (!cancelled) setTags(res.items ?? []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [config.type, id]);

  useEffect(() => {
    if (!editOpen || !relationFields.length) return;
    let cancelled = false;
    Promise.all(relationFields.map(async (field) => {
      const res = await apiFetch<{ items: Record<string, unknown>[] }>(`/api/records/${field.relation!.type}?limit=200`);
      return [field.key, res.items] as const;
    })).then((entries) => {
      if (!cancelled) setRelationOptions(Object.fromEntries(entries));
    }).catch(() => {
      if (!cancelled) setRelationOptions({});
    });
    return () => { cancelled = true; };
  }, [editOpen, relationFields]);

  useEffect(() => {
    if (!editOpen && !previewAttachment) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setEditOpen(false);
        setPreviewAttachment(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editOpen, previewAttachment]);

  const visibleFields = useMemo(
    () => config.fields.filter((field) => data?.item[field.key] != null && String(data.item[field.key]) !== ""),
    [config.fields, data],
  );

  function openEdit() {
    if (!data) return;
    setForm(Object.fromEntries(config.fields.map((field) => [field.key, data.item[field.key] == null ? "" : String(data.item[field.key])])));
    setFormError("");
    setFormPreviewMode(false);
    setEditOpen(true);
  }

  function relationItems(field: FieldConfig) {
    const all = relationOptions[field.key] ?? [];
    const dependency = field.relation?.dependsOn;
    if (!dependency) return all;
    const parentValue = form[dependency.formKey];
    if (!parentValue) return all;
    return all.filter((item) => String(item[dependency.targetKey] ?? "") === parentValue);
  }

  function updateFormField(field: FieldConfig, value: string) {
    const next = { ...form, [field.key]: value };
    if (field.relation?.dependsOn && value) {
      const chosen = (relationOptions[field.key] ?? []).find((item) => String(item.id) === value);
      const inherited = chosen?.[field.relation.dependsOn.targetKey];
      if (inherited) next[field.relation.dependsOn.formKey] = String(inherited);
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of relationFields) {
        const dependency = candidate.relation?.dependsOn;
        if (!dependency || !next[candidate.key]) continue;
        const chosen = (relationOptions[candidate.key] ?? []).find((item) => String(item.id) === next[candidate.key]);
        const expected = next[dependency.formKey];
        if (expected && chosen && String(chosen[dependency.targetKey] ?? "") !== expected) {
          next[candidate.key] = "";
          changed = true;
        }
      }
    }
    setForm(next);
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      const payload = Object.fromEntries(config.fields.map((field) => [
        field.key,
        field.type === "number" ? (form[field.key] === "" ? null : Number(form[field.key])) : form[field.key] || null,
      ]));
      await apiFetch(`/api/records/${config.type}/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
      setEditOpen(false);
      load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function toggleArchive() {
    if (!data) return;
    setActionError("");
    const archived = !Boolean(data.item.archivedAt);
    try {
      await apiFetch(`/api/records/${config.type}/${id}`, { method: "PATCH", body: JSON.stringify({ archived }) });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "归档状态切换失败");
    }
  }

  async function removeRecord() {
    if (!data) return;
    if (!confirm(`确定永久删除“${String(data.item.title)}”？相关任务、附件和关联也会删除。`)) return;
    setActionError("");
    try {
      await apiFetch(`/api/records/${config.type}/${id}`, { method: "DELETE" });
      router.push(`/${config.type}`);
      router.refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "删除失败");
    }
  }

  async function restoreRevision(revisionId: string) {
    if (!confirm("确定回滚到此版本？当前内容会先自动保存为一个新版本。")) return;
    setActionError("");
    setBusy(true);
    try {
      await apiFetch(`/api/records/${config.type}/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ restoreRevisionId: revisionId }),
      });
      setSelectedRevision(null);
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "版本恢复失败");
    } finally {
      setBusy(false);
    }
  }

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    if (!taskTitle.trim()) return;
    setBusy(true);
    setActionError("");
    try {
      await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify({ title: taskTitle, dueAt: taskDue || null, entityType: config.type, entityId: id, status: "todo", priority: "medium", progress: 0, kind: "task" }),
      });
      setTaskTitle("");
      setTaskDue("");
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "添加任务失败");
    } finally {
      setBusy(false);
    }
  }

  async function toggleTask(task: Record<string, unknown>) {
    setActionError("");
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ status: task.status === "done" ? "todo" : "done" }) });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "更新任务失败");
    }
  }

  async function upload(file?: File) {
    if (!file) return;
    setBusy(true);
    setActionError("");
    try {
      const formData = new FormData();
      formData.set("file", file);
      formData.set("entityType", config.type);
      formData.set("entityId", id);
      await apiFetch("/api/attachments", { method: "POST", body: formData });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "上传失败");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeAttachment(attachmentId: string) {
    if (!confirm("确定删除这个附件？")) return;
    setActionError("");
    try {
      await apiFetch(`/api/attachments/${attachmentId}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "删除附件失败");
    }
  }

  async function createLinkAction() {
    if (!linkId) return;
    setActionError("");
    try {
      await apiFetch("/api/links", {
        method: "POST",
        body: JSON.stringify({ sourceType: config.type, sourceId: id, targetType: linkType, targetId: linkId, relation: "related" }),
      });
      setLinkId("");
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "建立关联失败");
    }
  }

  async function removeLink(linkIdValue: string) {
    setActionError("");
    try {
      await apiFetch(`/api/links?id=${linkIdValue}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "移除关联失败");
    }
  }

  async function saveTags(nextNames: string[]) {
    setActionError("");
    try {
      const res = await apiFetch<{ items: { id: string; name: string; color: string }[] }>("/api/tags", {
        method: "PUT",
        body: JSON.stringify({ entityType: config.type, entityId: id, tags: nextNames }),
      });
      setTags(res.items ?? []);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "更新标签失败");
    }
  }

  async function addTag(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = tagInput.trim();
    if (!cleaned) return;
    const parts = cleaned.split(/[;；,，]/).map((s) => s.trim()).filter(Boolean);
    await saveTags([...tags.map((t) => t.name), ...parts]);
    setTagInput("");
  }

  const revisionChanges = useMemo(() => {
    if (!selectedRevision || !data) return [];
    try {
      const snap = JSON.parse(selectedRevision.snapshot) as Record<string, unknown>;
      return config.fields
        .map((field) => ({
          key: field.key,
          label: field.label,
          before: snap[field.key] == null || snap[field.key] === "" ? "—" : String(snap[field.key]),
          after: data.item[field.key] == null || data.item[field.key] === "" ? "—" : String(data.item[field.key]),
        }))
        .filter((row) => row.before !== row.after);
    } catch {
      return [];
    }
  }, [selectedRevision, data, config.fields]);

  if (error) return <div className="load-error"><p>{error}</p><Link className="button secondary" href={`/${config.type}`}>返回列表</Link></div>;
  if (!data) return <div className="detail-skeleton"><span /><span /><span /></div>;

  const isArchived = Boolean(data.item.archivedAt);

  return (
    <div className="detail-page">
      <div className="detail-topbar">
        <Link className="back-link" href={`/${config.type}`}><ArrowLeft size={17} />返回{config.title}</Link>
        <div className="detail-actions">
          <button className="button secondary" onClick={openEdit}><Pencil size={15} />编辑</button>
          <button className="button secondary" onClick={toggleArchive}>
            {isArchived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
            {isArchived ? "恢复记录" : "归档"}
          </button>
          <button className="button danger-subtle" onClick={removeRecord}><Trash2 size={15} />删除</button>
        </div>
      </div>

      {actionError && <p className="form-error settings-error" role="alert">{actionError}</p>}

      <header className="detail-hero">
        <div>
          <div className="detail-kinds">
            {config.statusOptions.length > 0 && (
              <span className={`status-badge status-${data.item.status}`}>{getStatusLabel(config.type, String(data.item.status ?? ""))}</span>
            )}
            {isArchived && <span className="status-badge warn">已归档</span>}
            {Boolean(data.item.code) && <span>{String(data.item.code)}</span>}
            {Boolean(data.item.doi) && <span>DOI {String(data.item.doi)}</span>}
          </div>
          <h1>{String(data.item.title)}</h1>
          {data.item.summary || data.item.abstract || data.item.evidence || data.item.claim ? (
            <MarkdownContent
              className="detail-hero-md"
              text={String(data.item.summary ?? data.item.abstract ?? data.item.evidence ?? data.item.claim)}
            />
          ) : (
            <p>尚未补充摘要或说明。</p>
          )}
        </div>
        <div className="detail-rail">
          <span>最后更新</span>
          <strong>{formatDate(String(data.item.updatedAt), true)}</strong>
          <span>记录标识</span>
          <code>{id.slice(0, 8)}</code>
        </div>
      </header>

      <div className="detail-layout">
        <main>
          <section className="detail-section">
            <div className="section-row"><div><h2>记录信息</h2><p>用于检索、统计和晋升证据汇总</p></div></div>
            <dl className="detail-fields">
              {visibleFields.filter((field) => !["title", "summary", "abstract", "notes", "evidence"].includes(field.key)).map((field) => {
                const parent = field.relation ? data.parentSummaries?.[field.key] : undefined;
                return (
                  <div key={field.key} className={field.type === "textarea" ? "detail-field-wide" : ""}>
                    <dt>{field.label}</dt>
                    <dd>
                      {parent ? (
                        <Link className="detail-relation-link" href={`/${parent.type}/${parent.id}`}>{parent.title}</Link>
                      ) : field.type === "date" ? (
                        formatDate(String(data.item[field.key]))
                      ) : field.key === "status" ? (
                        getStatusLabel(config.type, String(data.item[field.key]))
                      ) : field.type === "textarea" ? (
                        <MarkdownContent text={String(data.item[field.key])} />
                      ) : (
                        String(data.item[field.key])
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {Boolean(data.item.notes) && (
              <div className="detail-notes"><h3>备注</h3><MarkdownContent text={String(data.item.notes)} /></div>
            )}
          </section>

          {config.type === "experiments" && (
            <section className="detail-section">
              <div className="section-row">
                <div>
                  <h2>实验运行与工况对比</h2>
                  <p>已关联 {data.experimentRuns?.length ?? 0} 次运行记录，支持横向对照参数与结果。</p>
                </div>
                <div className="detail-actions">
                  {(data.experimentRuns?.length ?? 0) >= 2 && (
                    <button type="button" className="button secondary" onClick={() => setCompareRunsOpen(true)}>
                      <GitCompareArrows size={15} />对比运行工况
                    </button>
                  )}
                  <Link className="button secondary" href={`/runs?new=1&experimentId=${id}`}>
                    <Plus size={15} />新建运行
                  </Link>
                </div>
              </div>
              {data.experimentRuns?.length ? (
                <div className="experiment-runs-list">
                  {data.experimentRuns.map((run) => (
                    <Link key={String(run.id)} href={`/runs/${String(run.id)}`} className="experiment-run-row">
                      <div>
                        <strong>{String(run.title)}</strong>
                        <small>
                          {run.runAt ? formatDate(String(run.runAt)) : "未设日期"}
                          {run.errorMetric != null ? ` · 误差 ${String(run.errorMetric)}` : ""}
                        </small>
                      </div>
                      <span className={`status-badge status-${String(run.status ?? "planned")}`}>
                        {getStatusLabel("runs", String(run.status ?? "planned"))}
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="subtle-empty">该实验还没有关联运行记录，点击右上角即可添加。</p>
              )}
            </section>
          )}

          <section className="detail-section">
            <div className="section-row"><div><h2>任务与节点</h2><p>这些事项会同步到统一任务中心</p></div></div>
            <form className="quick-task" onSubmit={addTask}>
              <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="添加下一步行动…" required />
              <input type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} aria-label="截止日期" />
              <button className="button primary" disabled={busy}><Plus size={16} />添加</button>
            </form>
            <div className="detail-task-list">
              {data.tasks.length ? data.tasks.map((task) => {
                const due = task.due_at ?? task.dueAt;
                const priority = String(task.priority ?? "medium");
                return (
                  <button key={String(task.id)} onClick={() => toggleTask(task)} className={task.status === "done" ? "done" : ""}>
                    <span className="task-check">{task.status === "done" && <Check size={14} />}</span>
                    <div>
                      <strong>{String(task.title)}</strong>
                      <small>{due ? `${formatDate(String(due))} 截止` : "未设截止日期"}</small>
                    </div>
                    <span className={`status-badge priority-${priority}`}>{taskPriorityLabel[priority] ?? priority}</span>
                  </button>
                );
              }) : <p className="subtle-empty">还没有关联任务。</p>}
            </div>
          </section>
        </main>

        <aside>
          <section className="side-section">
            <div className="section-row">
              <div><h2>附件材料</h2><p>{data.attachments.length} 个文件</p></div>
              <button className="icon-button" onClick={() => fileRef.current?.click()} aria-label="上传附件">
                {busy ? <LoaderCircle className="spin" size={18} /> : <UploadCloud size={18} />}
              </button>
              <input ref={fileRef} type="file" hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.zip" onChange={(e) => upload(e.target.files?.[0])} />
            </div>
            <div className="attachment-list">
              {data.attachments.length ? data.attachments.map((file) => (
                <div key={file.id}>
                  <span><Paperclip size={16} /></span>
                  <div><strong>{file.originalName}</strong><small>{formatBytes(file.size)} · {formatDate(file.createdAt)}</small></div>
                  {PREVIEWABLE_MIMES.has(file.mimeType) && (
                    <button type="button" className="icon-button" onClick={() => setPreviewAttachment(file)} aria-label="在线预览" title="在线预览">
                      <Eye size={16} />
                    </button>
                  )}
                  <a className="icon-button" href={`/api/attachments/${file.id}`} aria-label="下载"><Download size={16} /></a>
                  <button className="icon-button danger" onClick={() => removeAttachment(file.id)} aria-label="删除"><Trash2 size={15} /></button>
                </div>
              )) : (
                <button className="upload-empty" onClick={() => fileRef.current?.click()}>
                  <FileArchive size={22} /><span>上传论文、表格或证明材料</span>
                </button>
              )}
            </div>
          </section>

          <section className="side-section">
            <div className="section-row"><div><h2>结构化标签</h2><p>跨模块复用标签</p></div></div>
            <div className="tag-chips-bar">
              {tags.length ? tags.map((tag) => (
                <span key={tag.id} className="tag-chip">
                  <Tag size={12} />
                  {tag.name}
                  <button
                    type="button"
                    aria-label={`移除标签 ${tag.name}`}
                    onClick={() => void saveTags(tags.filter((t) => t.id !== tag.id).map((t) => t.name))}
                  >
                    <X size={11} />
                  </button>
                </span>
              )) : <p className="subtle-empty">暂无标签。</p>}
            </div>
            <form className="tag-add-form" onSubmit={addTag}>
              <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="添加标签（可逗号分隔）…" maxLength={80} />
              <button type="submit" className="button secondary" disabled={!tagInput.trim()}>添加</button>
            </form>
          </section>

          <section className="side-section">
            <div className="section-row"><div><h2>关联成果</h2><p>建立研究链路</p></div></div>
            <div className="link-builder">
              <select value={linkType} onChange={(e) => { setLinkType(e.target.value); setLinkId(""); setLinkSearch(""); }}>
                {Object.values(modules).map((module) => (
                  <option value={module.type} key={module.type}>{module.singular}</option>
                ))}
              </select>
              <input
                type="search"
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
                placeholder="输入标题筛选目标记录…"
                aria-label="筛选目标关联记录"
              />
              <select value={linkId} onChange={(e) => setLinkId(e.target.value)}>
                <option value="">选择记录</option>
                {linkOptions.map((item) => <option value={String(item.id)} key={String(item.id)}>{String(item.title)}</option>)}
              </select>
              <button className="button secondary" onClick={createLinkAction} disabled={!linkId}><Link2 size={15} />建立关联</button>
            </div>
            <div className="related-list">
              {data.links.map((link) => {
                const otherPath = link.otherPath ? String(link.otherPath) : null;
                const otherType = String(link.otherType ?? "");
                return (
                  <div key={String(link.id)}>
                    <span><Link2 size={15} /></span>
                    <div>
                      {otherPath ? (
                        <Link className="detail-relation-link" href={otherPath}><strong>{String(link.otherTitle)}</strong></Link>
                      ) : (
                        <strong>{String(link.otherTitle)}</strong>
                      )}
                      <small>{moduleLabels[otherType] ?? otherType}</small>
                    </div>
                    <button className="icon-button" onClick={() => removeLink(String(link.id))} aria-label="移除关联"><X size={15} /></button>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="side-section">
            <div className="section-row"><div><h2>版本历史</h2><p>最近 {data.revisions?.length ?? 0} 次修改</p></div></div>
            <div className="revision-list">
              {(data.revisions ?? []).length ? data.revisions.map((revision) => (
                <div key={revision.id} className={selectedRevision?.id === revision.id ? "selected" : ""}>
                  <div>
                    <strong>{revision.actor === "mcp" ? "AI / MCP" : "用户修改"}</strong>
                    <small>{formatDate(revision.createdAt, true)}</small>
                  </div>
                  <button
                    type="button"
                    className="button ghost"
                    onClick={() => setSelectedRevision(selectedRevision?.id === revision.id ? null : revision)}
                  >
                    <History size={14} />{selectedRevision?.id === revision.id ? "收起" : "对比"}
                  </button>
                </div>
              )) : <p className="subtle-empty">暂无历史版本。</p>}
            </div>
            {selectedRevision && (
              <div className="revision-diff">
                <div className="revision-diff-head">
                  <strong>相对当前版本的字段差异</strong>
                  <button type="button" className="button secondary" onClick={() => restoreRevision(selectedRevision.id)} disabled={busy}>
                    <RotateCcw size={14} />恢复此版本
                  </button>
                </div>
                {revisionChanges.length ? (
                  <ul>
                    {revisionChanges.map((diff) => (
                      <li key={diff.key}>
                        <span>{diff.label}</span>
                        <small>历史：{diff.before}</small>
                        <small>当前：{diff.after}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="subtle-empty">该版本与当前字段内容一致。</p>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>

      {editOpen && (
        <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && setEditOpen(false)}>
          <section className="sheet-panel record-sheet" role="dialog" aria-modal="true" aria-label={`编辑${config.singular}`}>
            <header>
              <div><h2>编辑{config.singular}</h2><p>修改前的版本会自动保留；长文本字段支持 Markdown 与 LaTeX（$...$ / $$...$$）。</p></div>
              <div className="detail-actions">
                <button type="button" className="button ghost" onClick={() => setFormPreviewMode((v) => !v)}>
                  {formPreviewMode ? "继续编辑" : "预览 Markdown"}
                </button>
                <button className="icon-button" onClick={() => setEditOpen(false)} aria-label="关闭"><X size={20} /></button>
              </div>
            </header>
            <form onSubmit={saveEdit}>
              <div className="form-grid">
                {config.fields.map((field) => (
                  <label key={field.key} className={field.wide ? "wide" : ""}>
                    <span>{field.label}{field.required && <b>*</b>}</span>
                    {field.relation ? (
                      <select value={form[field.key] ?? ""} onChange={(e) => updateFormField(field, e.target.value)} required={field.required}>
                        <option value="">未关联</option>
                        {relationItems(field).map((option) => (
                          <option key={String(option.id)} value={String(option.id)}>
                            {String(option.title)}{option.status ? ` · ${getStatusLabel(field.relation!.type, String(option.status))}` : ""}
                          </option>
                        ))}
                      </select>
                    ) : field.type === "textarea" ? (
                      formPreviewMode ? (
                        <div className="md-preview-box">
                          {form[field.key]?.trim() ? <MarkdownContent text={form[field.key]} /> : <span className="subtle-empty">暂无内容</span>}
                        </div>
                      ) : (
                        <textarea value={form[field.key] ?? ""} onChange={(e) => updateFormField(field, e.target.value)} placeholder={field.placeholder} rows={4} required={field.required} />
                      )
                    ) : field.type === "select" ? (
                      <select value={form[field.key] ?? ""} onChange={(e) => updateFormField(field, e.target.value)}>
                        {!field.required && <option value="">未设置</option>}
                        {field.options?.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    ) : (
                      <input type={field.type ?? "text"} value={form[field.key] ?? ""} onChange={(e) => updateFormField(field, e.target.value)} placeholder={field.placeholder} required={field.required} step={field.type === "number" ? "any" : undefined} />
                    )}
                  </label>
                ))}
              </div>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <footer>
                <button type="button" className="button ghost" onClick={() => setEditOpen(false)}>取消</button>
                <button className="button primary" disabled={busy}><CheckSquare2 size={16} />保存修改</button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {previewAttachment && (
        <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && setPreviewAttachment(null)}>
          <section className="sheet-panel preview-modal" role="dialog" aria-modal="true" aria-label={`预览 ${previewAttachment.originalName}`}>
            <header>
              <div>
                <h2>{previewAttachment.originalName}</h2>
                <p>{formatBytes(previewAttachment.size)} · {previewAttachment.mimeType}</p>
              </div>
              <div className="detail-actions">
                <a className="button secondary" href={`/api/attachments/${previewAttachment.id}`}><Download size={15} />下载</a>
                <button className="icon-button" onClick={() => setPreviewAttachment(null)} aria-label="关闭"><X size={20} /></button>
              </div>
            </header>
            <div className="preview-stage">
              {previewAttachment.mimeType.startsWith("image/") ? (
                <img className="preview-image" src={`/api/attachments/${previewAttachment.id}?inline=1`} alt={previewAttachment.originalName} />
              ) : (
                <iframe
                  className="preview-pdf"
                  src={`/api/attachments/${previewAttachment.id}?inline=1`}
                  title={previewAttachment.originalName}
                />
              )}
            </div>
          </section>
        </div>
      )}

      {config.type === "experiments" && data.experimentRuns && (
        <RunsCompareModal
          open={compareRunsOpen}
          runs={data.experimentRuns}
          onClose={() => setCompareRunsOpen(false)}
        />
      )}
    </div>
  );
}
