"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileCode2, LoaderCircle, Upload, X } from "lucide-react";
import { apiFetch } from "@/lib/client-api";

type Preview = {
  title: string;
  authors: string;
  venue: string;
  venueType: "journal" | "conference" | "preprint" | "book" | "thesis" | "other";
  year: number | null;
  doi: string | null;
  url: string;
  abstract: string;
  keywords: string;
  raw: string;
  identity: string;
  duplicateId: string | null;
  duplicateArchived?: boolean;
};

export function BibtexImport({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Preview[]>([]);
  const [selected, setSelected] = useState(new Set<number>());
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState("");
  const [strategy, setStrategy] = useState<"skip" | "merge">("skip");

  useEffect(() => {
    if (!open) {
      setItems([]);
      setSelected(new Set());
      setError("");
      setSummary("");
      setStrategy("skip");
      setDragging(false);
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function read(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    setSummary("");
    try {
      const bibtex = await file.text();
      const data = await apiFetch<{ items: Preview[] }>("/api/bibtex/preview", { method: "POST", body: JSON.stringify({ bibtex }) });
      setItems(data.items);
      setSelected(new Set(data.items.map((_, index) => index)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取失败");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function runImport() {
    setBusy(true);
    setError("");
    try {
      const chosen = items.filter((_, index) => selected.has(index));
      const result = await apiFetch<{ created: number; updated: number; skipped: number }>("/api/bibtex/import", {
        method: "POST",
        body: JSON.stringify({ items: chosen, duplicateStrategy: strategy }),
      });
      setSummary(`导入完成：新增 ${result.created}，更新 ${result.updated}，跳过 ${result.skipped}`);
      onImported();
      setTimeout(() => onClose(), 800);
    } catch (e) {
      setError(e instanceof Error ? e.message : "导入失败");
    } finally {
      setBusy(false);
    }
  }

  function handleDrop(event: React.DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void read(file);
  }

  return (
    <div className="sheet-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="sheet-panel import-sheet" role="dialog" aria-modal="true" aria-label="导入 BibTeX">
        <header>
          <div><h2>导入 BibTeX</h2><p>先预览和去重，再写入文献库。</p></div>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button>
        </header>

        {!items.length ? (
          <button
            type="button"
            className={`drop-zone ${dragging ? "dragging" : ""}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            disabled={busy}
          >
            <span>{busy ? <LoaderCircle className="spin" size={28} /> : <FileCode2 size={28} />}</span>
            <strong>{busy ? "正在解析…" : "点击或拖放 .bib 文件到此处"}</strong>
            <p>单次最多 5 MB；支持中文作者与常见 BibTeX 字段。</p>
            <input ref={fileRef} type="file" accept=".bib,text/plain" hidden onChange={(e) => read(e.target.files?.[0])} />
          </button>
        ) : (
          <>
            <div className="import-toolbar">
              <label>
                <input
                  type="checkbox"
                  checked={selected.size === items.length && items.length > 0}
                  onChange={(e) => setSelected(e.target.checked ? new Set(items.map((_, i) => i)) : new Set())}
                />
                全选 {items.length} 条
              </label>
              <select value={strategy} onChange={(e) => setStrategy(e.target.value as "skip" | "merge")}>
                <option value="skip">重复时跳过</option>
                <option value="merge">重复时补充元数据（保留已有笔记）</option>
              </select>
            </div>
            <div className="import-list">
              {items.map((item, index) => (
                <label key={`${item.identity}-${index}`} className={item.duplicateId ? "duplicate" : ""}>
                  <input
                    type="checkbox"
                    checked={selected.has(index)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      e.target.checked ? next.add(index) : next.delete(index);
                      setSelected(next);
                    }}
                  />
                  <div>
                    <strong>{item.title}</strong>
                    <p>{item.authors || "作者未知"} · {item.venue || "载体未知"} · {item.year ?? "年份未知"}</p>
                  </div>
                  {item.duplicateId ? (
                    <span className="status-badge warn">{item.duplicateArchived ? "与已归档记录重复" : "可能重复"}</span>
                  ) : (
                    <span className="status-badge success"><CheckCircle2 size={13} />新记录</span>
                  )}
                </label>
              ))}
            </div>
          </>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}
        {summary && <p className="form-success" role="status">{summary}</p>}
        <footer>
          <button type="button" className="button ghost" onClick={onClose}>取消</button>
          {items.length > 0 && (
            <button type="button" className="button primary" onClick={runImport} disabled={busy || !selected.size}>
              {busy ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />}导入 {selected.size} 条
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
