"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, BookUp2, CheckSquare2, ChevronLeft, ChevronRight, Download, FilePlus2, FolderKanban, GitCompareArrows, LoaderCircle, Pencil, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { apiFetch, formatDate } from "@/lib/client-api";
import { FieldConfig, ModuleConfig, getStatusLabel } from "@/lib/module-config";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { BibtexImport } from "@/components/bibtex-import";
import { RunsCompareModal } from "@/components/runs-compare-modal";

type Item = Record<string, unknown> & { id: string; title: string };

const PAGE_SIZE = 50;

export function ModuleView({ config, initialItems, initialTotal }: { config: ModuleConfig; initialItems: Item[]; initialTotal?: number }) {
  const [items, setItems] = useState<Item[]>(initialItems);
  const [total, setTotal] = useState(initialTotal ?? initialItems.length);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [archived, setArchived] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [form, setForm] = useState<Record<string, string>>(initialForm(config));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupNotice, setLookupNotice] = useState("");
  const [relationOptions, setRelationOptions] = useState<Record<string, Item[]>>({});
  const [relationQueries, setRelationQueries] = useState<Record<string, string>>({});
  const initialLoadSkipped = useRef(false);

  const relationFields = useMemo(() => config.fields.filter((field) => field.relation), [config]);

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    if (query) params.set("q", query);
    if (status) params.set("status", status);
    if (archived) params.set("archived", "true");
    apiFetch<{ items: Item[]; total: number }>(`/api/records/${config.type}?${params}`)
      .then((data) => {
        setItems(data.items);
        setTotal(data.total ?? data.items.length);
        setLoading(false);
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
  }, [query, status, archived, page, config.type]);

  async function ensureRelationOptions() {
    if (!relationFields.length) return;
    const byType = new Map<string, Promise<Item[]>>();
    for (const field of relationFields) {
      const type = field.relation!.type;
      if (!byType.has(type)) {
        byType.set(type, apiFetch<{ items: Item[] }>(`/api/records/${type}?limit=200`).then((data) => data.items));
      }
    }
    const next: Record<string, Item[]> = {};
    await Promise.all(relationFields.map(async (field) => {
      next[field.key] = await byType.get(field.relation!.type)!;
    }));
    setRelationOptions(next);
  }

  async function searchRelationField(field: FieldConfig, q: string) {
    setRelationQueries((prev) => ({ ...prev, [field.key]: q }));
    const type = field.relation!.type;
    const qs = new URLSearchParams({ limit: "100" });
    if (q.trim()) qs.set("q", q.trim());
    try {
      const data = await apiFetch<{ items: Item[] }>(`/api/records/${type}?${qs.toString()}`);
      setRelationOptions((prev) => {
        const currentId = form[field.key];
        const existingCurrent = currentId ? (prev[field.key] ?? []).find((item) => item.id === currentId) : undefined;
        const merged = existingCurrent && !data.items.some((item) => item.id === existingCurrent.id)
          ? [existingCurrent, ...data.items]
          : data.items;
        return { ...prev, [field.key]: merged };
      });
    } catch {
      // Keep existing options on transient search failure
    }
  }

  function openCreate(overrides: Record<string, string> = {}) {
    void ensureRelationOptions();
    setEditing(null);
    setForm({ ...initialForm(config), ...overrides });
    setFormError("");
    setLookupQuery("");
    setLookupNotice("");
    setSheetOpen(true);
  }

  function openEdit(item: Item) {
    void ensureRelationOptions();
    setEditing(item);
    setForm(Object.fromEntries(config.fields.map((field) => [field.key, item[field.key] == null ? "" : String(item[field.key])])));
    setFormError("");
    setLookupQuery("");
    setLookupNotice("");
    setSheetOpen(true);
  }

  async function runLookup() {
    if (!lookupQuery.trim()) return;
    setLookupBusy(true);
    setLookupNotice("");
    setFormError("");
    try {
      const res = await apiFetch<{
        source: "crossref" | "arxiv";
        item: Record<string, string | number | null>;
        duplicateId: string | null;
        duplicateArchived: boolean;
      }>("/api/literature/lookup", {
        method: "POST",
        body: JSON.stringify({ query: lookupQuery.trim() }),
      });
      const fieldKeys = new Set(config.fields.map((f) => f.key));
      setForm((prev) => {
        const next = { ...prev };
        for (const [key, val] of Object.entries(res.item)) {
          if (!fieldKeys.has(key) || val == null || val === "") continue;
          next[key] = String(val);
        }
        return next;
      });
      const srcName = res.source === "crossref" ? "Crossref" : "arXiv";
      const dupText = res.duplicateId
        ? res.duplicateArchived
          ? "（提示：文献库中已存在同条已归档记录）"
          : "（提示：文献库中已存在同条记录）"
        : "";
      setLookupNotice(`已从 ${srcName} 自动填充元数据${dupText}`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "元数据检索失败");
    } finally {
      setLookupBusy(false);
    }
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
      const chosen = (relationOptions[field.key] ?? []).find((item) => item.id === value);
      const inherited = chosen?.[field.relation.dependsOn.targetKey];
      if (inherited) next[field.relation.dependsOn.formKey] = String(inherited);
    }

    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of relationFields) {
        const dependency = candidate.relation?.dependsOn;
        if (!dependency || !next[candidate.key]) continue;
        const chosen = (relationOptions[candidate.key] ?? []).find((item) => item.id === next[candidate.key]);
        const expected = next[dependency.formKey];
        if (expected && chosen && String(chosen[dependency.targetKey] ?? "") !== expected) {
          next[candidate.key] = "";
          changed = true;
        }
      }
    }
    setForm(next);
  }

  function relationLabel(field: FieldConfig, item: Item) {
    const value = item[field.key];
    if (!value) return "—";
    const serverTitle = item[`${field.key}Title`];
    if (serverTitle) return String(serverTitle);
    const option = (relationOptions[field.key] ?? []).find((candidate) => candidate.id === String(value));
    return option?.title ?? String(value).slice(0, 8);
  }

  useEffect(() => {
    setSelected(new Set());
  }, [query, status, archived, page, config.type]);

  useEffect(() => {
    setPage(0);
  }, [query, status, archived, config.type]);

  useEffect(() => {
    if (!initialLoadSkipped.current) {
      initialLoadSkipped.current = true;
      return;
    }
    const timer = window.setTimeout(load, query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [load, query]);

  useEffect(() => {
    if (!sheetOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSheetOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [sheetOpen]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") {
      const overrides = Object.fromEntries(config.fields.flatMap((field) => {
        const value = params.get(field.key);
        return value ? [[field.key, value]] : [];
      }));
      openCreate(overrides);
    }
    if (config.type === "literature" && params.get("import") === "1") setImportOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.type]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const payload = Object.fromEntries(config.fields.map((field) => [
        field.key,
        field.type === "number" ? (form[field.key] === "" ? null : Number(form[field.key])) : form[field.key] || null,
      ]));
      await apiFetch(editing ? `/api/records/${config.type}/${editing.id}` : `/api/records/${config.type}`, {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      setSheetOpen(false);
      load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function archive(item: Item, value = true) {
    setActionError("");
    try {
      await apiFetch(`/api/records/${config.type}/${item.id}`, { method: "PATCH", body: JSON.stringify({ archived: value }) });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "归档操作失败");
    }
  }

  async function remove(item: Item) {
    if (!confirm(`确定永久删除“${item.title}”？相关任务、附件和关联也会删除。`)) return;
    setActionError("");
    try {
      await apiFetch(`/api/records/${config.type}/${item.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "删除失败");
    }
  }

  async function batchArchive() {
    setActionError("");
    const nextArchived = !archived;
    try {
      await Promise.all([...selected].map((id) => apiFetch(`/api/records/${config.type}/${id}`, { method: "PATCH", body: JSON.stringify({ archived: nextArchived }) })));
      setSelected(new Set());
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : (nextArchived ? "批量归档失败" : "批量恢复失败"));
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function exportHref(format: "csv" | "bibtex") {
    const params = new URLSearchParams({ format });
    if (query) params.set("q", query);
    if (status) params.set("status", status);
    if (archived) params.set("archived", "true");
    return `/api/records/${config.type}/export?${params.toString()}`;
  }

  return (
    <div className="module-page">
      <PageHeader
        title={config.title}
        description={config.description}
        actions={
          <>
            {config.type === "literature" && <button className="button secondary" onClick={() => setImportOpen(true)}><BookUp2 size={16} />导入 BibTeX</button>}
            {(config.type === "literature" || config.type === "papers") && (
              <a className="button secondary" href={exportHref("bibtex")}><Download size={15} />导出 BibTeX</a>
            )}
            <a className="button secondary" href={exportHref("csv")}><Download size={15} />导出 CSV</a>
            <button className="button primary" onClick={() => openCreate()}><Plus size={16} />{config.addLabel}</button>
          </>
        }
      />

      <div className="list-toolbar">
        <div className="filter-search"><Search size={17} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`搜索${config.singular}…`} /></div>
        {config.statusOptions.length > 0 && (
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option>
            {config.statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
        <button className={`button toggle ${archived ? "active" : ""}`} onClick={() => setArchived(!archived)}>
          {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
          {archived ? "查看当前" : "查看归档"}
        </button>
        {config.type === "runs" && selected.size >= 2 && (
          <button className="button secondary" onClick={() => setCompareOpen(true)}>
            <GitCompareArrows size={16} />对比所选运行 ({selected.size})
          </button>
        )}
        {selected.size > 0 && (
          <button className={archived ? "button secondary" : "button danger-subtle"} onClick={batchArchive}>
            {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
            {archived ? `恢复 ${selected.size} 项` : `归档 ${selected.size} 项`}
          </button>
        )}
      </div>

      {actionError && <p className="form-error settings-error" role="alert">{actionError}</p>}

      <section className="data-surface">
        {loading ? (
          <div className="table-skeleton">{[1, 2, 3, 4].map((i) => <span key={i} />)}</div>
        ) : error ? (
          <div className="load-error compact"><p>{error}</p><button className="button secondary" onClick={load}>重试</button></div>
        ) : items.length ? (
          <>
            <div className="record-table-wrap">
              <table className="record-table">
                <thead>
                  <tr>
                    <th className="check-cell">
                      <input type="checkbox" aria-label="全选" checked={selected.size === items.length && items.length > 0} onChange={(e) => setSelected(e.target.checked ? new Set(items.map((item) => item.id)) : new Set())} />
                    </th>
                    {config.columns.map((column) => <th key={column.key}>{column.label}</th>)}
                    <th className="action-cell">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="check-cell">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${item.title}`}
                          checked={selected.has(item.id)}
                          onChange={(e) => {
                            const next = new Set(selected);
                            e.target.checked ? next.add(item.id) : next.delete(item.id);
                            setSelected(next);
                          }}
                        />
                      </td>
                      {config.columns.map((column, index) => {
                        const relationField = config.fields.find((field) => field.key === column.key && field.relation);
                        return (
                          <td key={column.key}>
                            {index === 0 ? (
                              <Link className="record-title" href={`/${config.type}/${item.id}`}>
                                <span>{String(item[column.key] ?? "未命名")}</span>
                                {Boolean(item.keywords) && <small>{String(item.keywords).split(/[;；,，]/).slice(0, 2).join(" · ")}</small>}
                              </Link>
                            ) : relationField ? (
                              <span className="relation-cell">{relationLabel(relationField, item)}</span>
                            ) : column.key === "status" ? (
                              <span className={`status-badge status-${item.status}`}>{getStatusLabel(config.type, String(item.status ?? ""))}</span>
                            ) : column.key.toLowerCase().includes("date") || column.key.endsWith("At") ? (
                              formatDate(String(item[column.key] ?? ""))
                            ) : column.key === "progress" ? (
                              <span className="cell-progress"><i><b style={{ width: `${Number(item.progress)}%` }} /></i>{Number(item.progress)}%</span>
                            ) : (
                              String(item[column.key] ?? "—")
                            )}
                          </td>
                        );
                      })}
                      <td className="action-cell">
                        <div className="row-actions">
                          <button className="icon-button" onClick={() => openEdit(item)} aria-label="编辑"><Pencil size={16} /></button>
                          <button className="icon-button" onClick={() => archive(item, !archived)} aria-label={archived ? "恢复" : "归档"}>
                            {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                          </button>
                          {archived && <button className="icon-button danger" onClick={() => remove(item)} aria-label="永久删除"><Trash2 size={16} /></button>}
                          <Link className="icon-button" href={`/${config.type}/${item.id}`} aria-label="查看详情"><ChevronRight size={17} /></Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="record-card-list">
              {items.map((item) => (
                <article className="record-mobile-card" key={item.id}>
                  <Link className="record-mobile-main" href={`/${config.type}/${item.id}`}>
                    <div className="record-mobile-head">
                      <strong>{item.title || "未命名"}</strong>
                      {item.status ? <span className={`status-badge status-${item.status}`}>{getStatusLabel(config.type, String(item.status))}</span> : null}
                    </div>
                    <div className="record-mobile-meta">
                      {config.columns.slice(1, 4).map((column) => {
                        const relationField = config.fields.find((field) => field.key === column.key && field.relation);
                        const value = relationField
                          ? relationLabel(relationField, item)
                          : column.key === "progress"
                            ? `${Number(item.progress ?? 0)}%`
                            : column.key.toLowerCase().includes("date") || column.key.endsWith("At")
                              ? formatDate(String(item[column.key] ?? ""))
                              : String(item[column.key] ?? "—");
                        return <span key={column.key}><small>{column.label}</small><b>{value}</b></span>;
                      })}
                    </div>
                  </Link>
                  <div className="record-mobile-actions">
                    <button className="button ghost" onClick={() => openEdit(item)}><Pencil size={15} />编辑</button>
                    <button className="button ghost" onClick={() => archive(item, !archived)}>
                      {archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}{archived ? "恢复" : "归档"}
                    </button>
                    <Link className="button secondary" href={`/${config.type}/${item.id}`}>查看<ChevronRight size={15} /></Link>
                  </div>
                </article>
              ))}
            </div>

            {total > PAGE_SIZE && (
              <div className="pagination-bar">
                <span>共 {total} 条 · 第 {page + 1} / {totalPages} 页</span>
                <div>
                  <button className="button secondary" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}><ChevronLeft size={15} />上一页</button>
                  <button className="button secondary" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>下一页<ChevronRight size={15} /></button>
                </div>
              </div>
            )}
          </>
        ) : (
          <EmptyState
            icon={config.type === "projects" ? FolderKanban : FilePlus2}
            title={archived ? "归档中没有记录" : config.emptyTitle}
            description={archived ? "已归档的记录会保留在这里。" : config.emptyDescription}
            action={!archived && <button className="button primary" onClick={() => openCreate()}><Plus size={16} />{config.addLabel}</button>}
          />
        )}
      </section>

      {sheetOpen && (
        <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && setSheetOpen(false)}>
          <section className="sheet-panel record-sheet" role="dialog" aria-modal="true" aria-label={editing ? `编辑${config.singular}` : config.addLabel}>
            <header>
              <div><h2>{editing ? `编辑${config.singular}` : config.addLabel}</h2><p>{editing ? "修改前的版本会自动保留。" : "先记录关键信息，细节可以稍后补充。"}</p></div>
              <button className="icon-button" onClick={() => setSheetOpen(false)} aria-label="关闭"><X size={20} /></button>
            </header>
            <form onSubmit={save}>
              {(config.type === "literature" || config.type === "papers") && (
                <div className="lookup-bar">
                  <div>
                    <input
                      type="text"
                      value={lookupQuery}
                      onChange={(e) => setLookupQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void runLookup();
                        }
                      }}
                      placeholder="输入 DOI（如 10.1109/...）或 arXiv 编号（如 2401.12345）一键填充"
                    />
                    <button type="button" className="button secondary" disabled={lookupBusy || !lookupQuery.trim()} onClick={() => void runLookup()}>
                      {lookupBusy ? <LoaderCircle className="spin" size={15} /> : <Sparkles size={15} />}
                      {lookupBusy ? "检索中…" : "自动填充"}
                    </button>
                  </div>
                  {lookupNotice && <p className="form-success" role="status">{lookupNotice}</p>}
                </div>
              )}
              <div className="form-grid">
                {config.fields.map((field) => (
                  <label key={field.key} className={field.wide ? "wide" : ""}>
                    <span>{field.label}{field.required && <b>*</b>}</span>
                    {field.relation ? (
                      <div className="relation-select-wrap">
                        <input
                          type="search"
                          className="relation-search-input"
                          value={relationQueries[field.key] ?? ""}
                          onChange={(e) => void searchRelationField(field, e.target.value)}
                          placeholder={`按关键词检索${field.label}…`}
                          aria-label={`检索${field.label}`}
                        />
                        <select value={form[field.key] ?? ""} onChange={(e) => updateFormField(field, e.target.value)} required={field.required}>
                          <option value="">未关联</option>
                          {relationItems(field).map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.title}{option.status ? ` · ${getStatusLabel(field.relation!.type, String(option.status))}` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : field.type === "textarea" ? (
                      <textarea value={form[field.key] ?? ""} onChange={(e) => updateFormField(field, e.target.value)} placeholder={field.placeholder} rows={4} required={field.required} />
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
                <button type="button" className="button ghost" onClick={() => setSheetOpen(false)}>取消</button>
                <button className="button primary" disabled={saving}>{saving ? "正在保存…" : <><CheckSquare2 size={16} />保存{config.singular}</>}</button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {config.type === "literature" && <BibtexImport open={importOpen} onClose={() => setImportOpen(false)} onImported={load} />}
      {config.type === "runs" && (
        <RunsCompareModal
          open={compareOpen}
          runs={items.filter((item) => selected.has(item.id))}
          onClose={() => setCompareOpen(false)}
        />
      )}
    </div>
  );
}

function initialForm(config: ModuleConfig) {
  const values: Record<string, string> = {};
  for (const field of config.fields) values[field.key] = field.options?.[0]?.[0] ?? (field.key === "progress" || field.key === "currentValue" ? "0" : "");
  return values;
}
