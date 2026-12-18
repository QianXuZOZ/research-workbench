"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Archive,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Edit3,
  GitBranch,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { AddStepsDialog, TopicFormDialog } from "@/components/explore-dialogs";
import { ExploreStepDrawer } from "@/components/explore-step-drawer";
import { ExploreTreeCanvas } from "@/components/explore-tree-canvas";
import { apiFetch } from "@/lib/client-api";
import {
  buildTopicOutlineMarkdown,
  topicStatusLabels,
  type ExploreFilterMode,
  type ExploreOrientation,
  type ResearchStep,
  type TopicListItem,
  type TopicTreeData,
} from "@/lib/explore-types";

export function ExploreWorkspace({
  initialTopicId = null,
  initialStepId = null,
}: {
  initialTopicId?: string | null;
  initialStepId?: string | null;
}) {
  const [topics, setTopics] = useState<TopicListItem[]>([]);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(initialTopicId);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(initialStepId);
  const [treeData, setTreeData] = useState<TopicTreeData | null>(null);
  const [loadingTopics, setLoadingTopics] = useState(true);
  const [loadingTree, setLoadingTree] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [showArchived, setShowArchived] = useState(false);
  const [filterMode, setFilterMode] = useState<ExploreFilterMode>("all");
  const [showCrossLinks, setShowCrossLinks] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [orientation, setOrientation] = useState<ExploreOrientation>("lr");
  const [viewMode, setViewMode] = useState<"tree" | "outline">("tree");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());

  const [topicDialogOpen, setTopicDialogOpen] = useState(false);
  const [editingTopic, setEditingTopic] = useState(false);
  const [addStepsParent, setAddStepsParent] = useState<{ open: boolean; parent: ResearchStep | null }>({
    open: false,
    parent: null,
  });
  const [confirmDeleteTopic, setConfirmDeleteTopic] = useState(false);
  const [copiedOutline, setCopiedOutline] = useState(false);

  const loadTopics = useCallback(async (opts?: { preferTopicId?: string | null; resolveStepId?: string | null }) => {
    setLoadingTopics(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (showArchived) qs.set("archived", "1");
      if (opts?.resolveStepId) qs.set("stepId", opts.resolveStepId);
      const queryStr = qs.toString();
      const data = await apiFetch<{ items: TopicListItem[]; resolvedTopicId: string | null }>(
        `/api/explore/topics${queryStr ? `?${queryStr}` : ""}`,
      );
      setTopics(data.items);
      setActiveTopicId((prev) => {
        const target = opts?.preferTopicId ?? data.resolvedTopicId ?? prev;
        if (target && data.items.some((t) => t.id === target)) return target;
        return data.items[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载论文题目列表失败");
    } finally {
      setLoadingTopics(false);
    }
  }, [showArchived]);

  const loadTree = useCallback(async (topicId: string) => {
    setLoadingTree(true);
    setError("");
    try {
      const data = await apiFetch<TopicTreeData>(`/api/explore/topics/${topicId}`);
      setTreeData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载探索树失败");
      setTreeData(null);
    } finally {
      setLoadingTree(false);
    }
  }, []);

  useEffect(() => {
    void loadTopics({ preferTopicId: initialTopicId, resolveStepId: initialStepId });
    // Run on mount and when showArchived toggles
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived]);

  useEffect(() => {
    if (!activeTopicId) {
      setTreeData(null);
      return;
    }
    setCollapsedIds(new Set());
    setConfirmDeleteTopic(false);
    void loadTree(activeTopicId);
  }, [activeTopicId, loadTree]);

  // Sync URL query params cleanly without triggering Next.js navigation.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (activeTopicId) url.searchParams.set("topicId", activeTopicId);
    else url.searchParams.delete("topicId");
    if (selectedStepId) url.searchParams.set("stepId", selectedStepId);
    else url.searchParams.delete("stepId");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [activeTopicId, selectedStepId]);

  function showTempNotice(msg: string) {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? "" : cur)), 2600);
  }

  function toggleCollapse(nodeId: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function collapseLowFeasibility() {
    if (!treeData) return;
    const next = new Set<string>();
    for (const s of treeData.steps) {
      if (s.feasibility === "low" || s.feasibility === "rejected" || s.decision === "prune") {
        next.add(s.id);
      }
    }
    setCollapsedIds(next);
  }

  async function refreshAll(preferTopicId?: string | null) {
    await loadTopics({ preferTopicId: preferTopicId ?? activeTopicId });
    const target = preferTopicId ?? activeTopicId;
    if (target) await loadTree(target);
  }

  async function handleArchiveTopic() {
    if (!treeData) return;
    try {
      const nextArchived = !treeData.topic.archivedAt;
      await apiFetch(`/api/explore/topics/${treeData.topic.id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived: nextArchived }),
      });
      setSelectedStepId(null);
      await loadTopics();
      showTempNotice(nextArchived ? "题目已归档" : "题目已恢复");
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    }
  }

  async function handleDeleteTopic() {
    if (!treeData) return;
    try {
      await apiFetch(`/api/explore/topics/${treeData.topic.id}`, { method: "DELETE" });
      setConfirmDeleteTopic(false);
      setSelectedStepId(null);
      setTreeData(null);
      await loadTopics();
      showTempNotice("论文题目及其探索树已删除");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除题目失败");
    }
  }

  async function handleCopyOutline() {
    if (!treeData) return;
    const md = buildTopicOutlineMarkdown(treeData.topic, treeData.steps);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedOutline(true);
      showTempNotice("已复制论文探索大纲 Markdown");
      window.setTimeout(() => setCopiedOutline(false), 2000);
    } catch {
      handleDownloadOutline();
    }
  }

  function handleDownloadOutline() {
    if (!treeData) return;
    const md = buildTopicOutlineMarkdown(treeData.topic, treeData.steps);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${treeData.topic.title.slice(0, 40)}-大纲.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const topic = treeData?.topic ?? null;
  const stats = treeData?.summary;

  return (
    <div className="explore-workspace">
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="explore-notice" role="status">{notice}</p>}

      <section className="explore-topbar-card">
        <div className="explore-topic-picker">
          <label htmlFor="explore-topic-select">当前探索题目</label>
          <select
            id="explore-topic-select"
            value={activeTopicId ?? ""}
            onChange={(e) => {
              setSelectedStepId(null);
              setActiveTopicId(e.target.value || null);
            }}
            disabled={loadingTopics || topics.length === 0}
          >
            {topics.length === 0 ? (
              <option value="">{loadingTopics ? "正在加载…" : showArchived ? "暂无已归档题目" : "暂无论文探索题目"}</option>
            ) : (
              topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}（{t.stats.total} 步 · 高可行 {t.stats.high}）
                </option>
              ))
            )}
          </select>
        </div>

        <div className="explore-topbar-actions">
          <button
            type="button"
            className="button primary"
            onClick={() => {
              setEditingTopic(false);
              setTopicDialogOpen(true);
            }}
          >
            <Plus size={16} />新建题目
          </button>
          {topic && (
            <>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setEditingTopic(true);
                  setTopicDialogOpen(true);
                }}
              >
                <Edit3 size={15} />编辑题目
              </button>
              <button type="button" className="button secondary" onClick={handleCopyOutline} title="复制纳入主线/高可行步骤大纲">
                {copiedOutline ? <Check size={15} /> : <Copy size={15} />}
                {copiedOutline ? "已复制" : "导出大纲"}
              </button>
              <button type="button" className="icon-button" onClick={handleDownloadOutline} title="下载 Markdown 大纲" aria-label="下载大纲">
                <Download size={16} />
              </button>
              <button type="button" className="icon-button" onClick={handleArchiveTopic} title={topic.archivedAt ? "恢复题目" : "归档题目"} aria-label={topic.archivedAt ? "恢复题目" : "归档题目"}>
                <Archive size={16} />
              </button>
              <button type="button" className="icon-button" onClick={() => setConfirmDeleteTopic((v) => !v)} title="删除题目" aria-label="删除题目">
                <Trash2 size={16} />
              </button>
            </>
          )}
          <button
            type="button"
            className={`button toggle ${showArchived ? "active" : ""}`}
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? "正在看归档" : "已归档"}
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => void refreshAll()}
            title="刷新探索树"
            aria-label="刷新"
          >
            <RefreshCw size={16} className={loadingTree ? "spin-icon" : ""} />
          </button>
        </div>
      </section>

      {confirmDeleteTopic && topic && (
        <div className="explore-delete-bar">
          <span>确认永久删除论文题目「{topic.title}」及其全部 {treeData?.steps.length ?? 0} 个研究步骤和附件？</span>
          <div className="explore-delete-actions">
            <button type="button" className="button secondary explore-mini-btn" onClick={() => setConfirmDeleteTopic(false)}>取消</button>
            <button type="button" className="button danger-subtle explore-mini-btn" onClick={handleDeleteTopic}>确认永久删除</button>
          </div>
        </div>
      )}

      {!topic ? (
        <section className="explore-empty-panel">
          <span className="explore-empty-icon"><GitBranch size={26} /></span>
          <h2>{loadingTopics ? "正在加载论文探索树…" : "开启你的第一棵论文探索树"}</h2>
          <p>
            让外部 AI 通过 MCP 辅助生成研究题目并拆解并行步骤，你在本地测试后把结论与可行性回写到对应分支，
            再用颜色快速识别高可行路径、剪枝死胡同，持续向论文主线收敛。
          </p>
          <div className="explore-empty-actions">
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setEditingTopic(false);
                setTopicDialogOpen(true);
              }}
            >
              <Plus size={16} />新建第一个论文题目
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="explore-topic-summary">
            <div className="explore-topic-info">
              <div className="explore-topic-meta-row">
                <span className="status-badge">{topicStatusLabels[topic.status]}</span>
                {topic.targetVenue && <span className="explore-chip">{topic.targetVenue}</span>}
                {topic.linkedPaperId && (
                  <Link className="explore-chip is-link" href={`/papers/${topic.linkedPaperId}`}>
                    <Link2 size={12} />关联论文：{topic.linkedPaperTitle ?? "查看"}
                  </Link>
                )}
                {topic.linkedProjectId && (
                  <Link className="explore-chip is-link" href={`/projects/${topic.linkedProjectId}`}>
                    <Link2 size={12} />关联项目：{topic.linkedProjectTitle ?? "查看"}
                  </Link>
                )}
              </div>
              <h2>{topic.title}</h2>
              {topic.summary && <p>{topic.summary}</p>}
            </div>

            {stats && (
              <div className="explore-stats-grid" aria-label="探索进度统计">
                <div><strong>{stats.total}</strong><span>总步骤</span></div>
                <div className="is-high"><strong>{stats.high}</strong><span>高可行</span></div>
                <div className="is-medium"><strong>{stats.medium}</strong><span>中可行</span></div>
                <div className="is-low"><strong>{stats.low + stats.rejected}</strong><span>低/不可行</span></div>
                <div><strong>{stats.unknown}</strong><span>待评估</span></div>
                <div className="is-outline"><strong>{stats.inOutline}</strong><span>论文主线</span></div>
              </div>
            )}
          </section>

          <section className="explore-filter-toolbar">
            <div className="filter-search explore-search-box">
              <Search size={15} />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="筛选研究步骤标题…"
                aria-label="筛选研究步骤"
              />
            </div>

            <div className="explore-filter-pills" role="group" aria-label="分支筛选">
              <button
                type="button"
                className={`button toggle explore-mini-btn ${filterMode === "all" ? "active" : ""}`}
                onClick={() => setFilterMode("all")}
              >
                全部节点
              </button>
              <button
                type="button"
                className={`button toggle explore-mini-btn ${filterMode === "active" ? "active" : ""}`}
                onClick={() => setFilterMode("active")}
              >
                隐藏已剪枝
              </button>
              <button
                type="button"
                className={`button toggle explore-mini-btn ${filterMode === "promising" ? "active" : ""}`}
                onClick={() => setFilterMode("promising")}
              >
                仅看中高可行主线
              </button>
              <button
                type="button"
                className={`button toggle explore-mini-btn ${showCrossLinks ? "active" : ""}`}
                onClick={() => setShowCrossLinks((v) => !v)}
              >
                跨分支边
              </button>
            </div>

            <div className="explore-tree-quick-ops">
              <button
                type="button"
                className="button ghost explore-mini-btn"
                onClick={() => setCollapsedIds(new Set())}
                title="展开全部子树"
              >
                <ChevronsUpDown size={14} />全部展开
              </button>
              <button
                type="button"
                className="button ghost explore-mini-btn"
                onClick={collapseLowFeasibility}
                title="折叠低可行与已剪枝分支"
              >
                <ChevronsDownUp size={14} />折叠低可行
              </button>
              <button
                type="button"
                className="button primary explore-mini-btn"
                onClick={() => setAddStepsParent({ open: true, parent: null })}
              >
                <Plus size={14} />新增根步骤
              </button>
            </div>
          </section>

          <ExploreTreeCanvas
            topic={topic}
            steps={treeData?.steps ?? []}
            links={treeData?.links ?? []}
            selectedStepId={selectedStepId}
            collapsedIds={collapsedIds}
            filterMode={filterMode}
            showCrossLinks={showCrossLinks}
            searchQuery={searchQuery}
            orientation={orientation}
            viewMode={viewMode}
            onSelectStep={(id) => setSelectedStepId(id)}
            onToggleCollapse={toggleCollapse}
            onAddChild={(parent) => setAddStepsParent({ open: true, parent })}
            onEditTopic={() => {
              setEditingTopic(true);
              setTopicDialogOpen(true);
            }}
            onOrientationChange={setOrientation}
            onViewModeChange={setViewMode}
          />
        </>
      )}

      <TopicFormDialog
        open={topicDialogOpen}
        topic={editingTopic ? topic : null}
        onClose={() => setTopicDialogOpen(false)}
        onSaved={(saved) => {
          void refreshAll(saved.id);
          showTempNotice(editingTopic ? "题目信息已更新" : "已创建新论文探索题目");
        }}
      />

      {topic && (
        <AddStepsDialog
          open={addStepsParent.open}
          topicId={topic.id}
          parentStep={addStepsParent.parent}
          onClose={() => setAddStepsParent({ open: false, parent: null })}
          onCreated={(items) => {
            if (addStepsParent.parent) {
              setCollapsedIds((prev) => {
                const next = new Set(prev);
                next.delete(addStepsParent.parent!.id);
                return next;
              });
            }
            void refreshAll(topic.id);
            showTempNotice(`已新增 ${items.length} 个研究步骤`);
          }}
        />
      )}

      <ExploreStepDrawer
        stepId={selectedStepId}
        allSteps={treeData?.steps ?? []}
        onClose={() => setSelectedStepId(null)}
        onSelectStep={(id) => setSelectedStepId(id)}
        onAddChild={(parent) => setAddStepsParent({ open: true, parent })}
        onChanged={() => void refreshAll(topic?.id)}
        onDeleted={() => {
          setSelectedStepId(null);
          void refreshAll(topic?.id);
          showTempNotice("研究步骤已删除");
        }}
      />
    </div>
  );
}
