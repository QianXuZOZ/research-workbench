"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  ListTree,
  Maximize2,
  Minus,
  Paperclip,
  Play,
  Plus,
  Scissors,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { TOPIC_ROOT_ID, computeExploreLayout } from "@/lib/explore-layout";
import {
  stepDecisionLabels,
  stepFeasibilityLabels,
  stepStatusLabels,
  topicStatusLabels,
  type ExploreFilterMode,
  type ExploreOrientation,
  type ResearchStep,
  type ResearchTopic,
  type StepFeasibility,
  type StepLink,
  type StepStatus,
} from "@/lib/explore-types";

function stripPreviewNoise(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*`$_~\[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function StatusIcon({ status }: { status: StepStatus }) {
  if (status === "done") return <CheckCircle2 size={12} />;
  if (status === "running") return <Play size={12} />;
  if (status === "blocked") return <AlertTriangle size={12} />;
  return <Clock size={12} />;
}

function FeasibilityDot({ feasibility }: { feasibility: StepFeasibility }) {
  return <span className={`feasibility-dot is-${feasibility}`} aria-hidden="true" />;
}

export function ExploreTreeCanvas({
  topic,
  steps,
  links,
  selectedStepId,
  collapsedIds,
  filterMode,
  showCrossLinks,
  searchQuery,
  orientation,
  viewMode,
  onSelectStep,
  onToggleCollapse,
  onAddChild,
  onEditTopic,
  onOrientationChange,
  onViewModeChange,
}: {
  topic: ResearchTopic;
  steps: ResearchStep[];
  links: StepLink[];
  selectedStepId: string | null;
  collapsedIds: Set<string>;
  filterMode: ExploreFilterMode;
  showCrossLinks: boolean;
  searchQuery: string;
  orientation: ExploreOrientation;
  viewMode: "tree" | "outline";
  onSelectStep: (stepId: string) => void;
  onToggleCollapse: (nodeId: string) => void;
  onAddChild: (parentStep: ResearchStep | null) => void;
  onEditTopic: () => void;
  onOrientationChange: (next: ExploreOrientation) => void;
  onViewModeChange: (next: "tree" | "outline") => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState({ x: 32, y: 32, zoom: 1 });
  const [dragging, setDragging] = useState(false);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);

  const layout = useMemo(
    () =>
      computeExploreLayout({
        topicTitle: topic.title,
        steps,
        links: showCrossLinks ? links : [],
        collapsedIds,
        filterMode,
        orientation,
      }),
    [topic.title, steps, links, showCrossLinks, collapsedIds, filterMode, orientation],
  );

  const highlightedIds = useMemo(() => {
    if (!selectedStepId) return null;
    const set = new Set<string>([selectedStepId]);
    const byId = new Map(steps.map((s) => [s.id, s]));
    let cursor = byId.get(selectedStepId)?.parentId ?? null;
    const seen = new Set<string>([selectedStepId]);
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      set.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    set.add(TOPIC_ROOT_ID);
    for (const s of steps) {
      if (s.parentId === selectedStepId) set.add(s.id);
    }
    return set;
  }, [selectedStepId, steps]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const fitToView = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 28;
    const scaleX = (rect.width - pad * 2) / Math.max(layout.width, 1);
    const scaleY = (rect.height - pad * 2) / Math.max(layout.height, 1);
    const zoom = Math.min(1, Math.max(0.38, Math.min(scaleX, scaleY)));
    const x = Math.round((rect.width - layout.width * zoom) / 2);
    const y = Math.round(Math.max(pad, (rect.height - layout.height * zoom) / 2));
    setTransform({ x, y, zoom });
  }, [layout.width, layout.height]);

  useEffect(() => {
    if (viewMode !== "tree") return;
    const id = window.requestAnimationFrame(() => fitToView());
    return () => window.cancelAnimationFrame(id);
  }, [topic.id, orientation, viewMode, fitToView]);

  const zoomBy = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const el = viewportRef.current;
    setTransform((prev) => {
      const nextZoom = Math.min(1.6, Math.max(0.35, Number((prev.zoom * factor).toFixed(3))));
      if (!el || clientX === undefined || clientY === undefined) {
        return { ...prev, zoom: nextZoom };
      }
      const rect = el.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const worldX = (px - prev.x) / prev.zoom;
      const worldY = (py - prev.y) / prev.zoom;
      return {
        x: px - worldX * nextZoom,
        y: py - worldY * nextZoom,
        zoom: nextZoom,
      };
    });
  }, []);

  useEffect(() => {
    if (viewMode !== "tree") return;
    const el = viewportRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      zoomBy(factor, e.clientX, e.clientY);
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [viewMode, zoomBy]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (viewMode !== "tree") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest(".explore-node-card, button, a, input, select")) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      pinchRef.current = {
        dist: Math.hypot(dx, dy) || 1,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
    } else {
      pinchRef.current = null;
    }
    setDragging(true);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(e.pointerId)) return;
    const prevPos = pointersRef.current.get(e.pointerId)!;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const dist = Math.hypot(dx, dy) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const last = pinchRef.current;
      if (last) {
        const factor = dist / last.dist;
        const panDx = midX - last.midX;
        const panDy = midY - last.midY;
        const el = viewportRef.current;
        setTransform((prev) => {
          const nextZoom = Math.min(1.6, Math.max(0.35, Number((prev.zoom * factor).toFixed(3))));
          if (!el) return { x: prev.x + panDx, y: prev.y + panDy, zoom: nextZoom };
          const rect = el.getBoundingClientRect();
          const px = midX - rect.left;
          const py = midY - rect.top;
          const worldX = (px - prev.x) / prev.zoom;
          const worldY = (py - prev.y) / prev.zoom;
          return {
            x: px - worldX * nextZoom + panDx,
            y: py - worldY * nextZoom + panDy,
            zoom: nextZoom,
          };
        });
      }
      pinchRef.current = { dist, midX, midY };
      return;
    }

    if (pointersRef.current.size === 1) {
      const dx = e.clientX - prevPos.x;
      const dy = e.clientY - prevPos.y;
      setTransform((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
    }
  }

  function onPointerUpOrCancel(e: React.PointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
  }

  // Outline tree structure for accessible/mobile view.
  const outlineTree = useMemo(() => {
    const stepMap = new Map(steps.map((s) => [s.id, s]));
    const children = new Map<string, ResearchStep[]>();
    const sorted = [...steps].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
    for (const s of sorted) {
      if (filterMode === "active" && s.decision === "prune") continue;
      const key = s.parentId && stepMap.has(s.parentId) ? s.parentId : TOPIC_ROOT_ID;
      const arr = children.get(key) ?? [];
      arr.push(s);
      children.set(key, arr);
    }
    if (filterMode === "promising") {
      const keep = new Set<string>();
      for (const s of sorted) {
        if (s.decision === "prune") continue;
        if (s.feasibility === "high" || s.feasibility === "medium" || s.inPaperOutline) {
          let cur: string | null = s.id;
          const guard = new Set<string>();
          while (cur && !guard.has(cur)) {
            guard.add(cur);
            keep.add(cur);
            cur = stepMap.get(cur)?.parentId ?? null;
          }
        }
      }
      for (const [k, list] of children) {
        children.set(k, list.filter((s) => keep.has(s.id)));
      }
    }
    return children;
  }, [steps, filterMode]);

  function renderOutlineBranch(parentKey: string, depth: number): React.ReactNode {
    const list = outlineTree.get(parentKey) ?? [];
    if (!list.length) return null;
    return (
      <ul className="explore-outline-list" style={{ paddingLeft: depth > 0 ? 20 : 0 }}>
        {list.map((step) => {
          const kids = outlineTree.get(step.id) ?? [];
          const collapsed = collapsedIds.has(step.id);
          const matched = normalizedQuery.length > 0 && step.title.toLowerCase().includes(normalizedQuery);
          return (
            <li key={step.id} className="explore-outline-item">
              <div
                className={`explore-outline-row ${selectedStepId === step.id ? "selected" : ""} ${matched ? "matched" : ""}`}
                data-feasibility={step.feasibility}
                data-pruned={step.decision === "prune" ? "true" : "false"}
              >
                <button
                  type="button"
                  className="explore-outline-expand"
                  disabled={kids.length === 0}
                  onClick={() => onToggleCollapse(step.id)}
                  aria-label={collapsed ? "展开子步骤" : "折叠子步骤"}
                >
                  {kids.length > 0 ? (collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />) : <Minus size={12} />}
                </button>
                <button type="button" className="explore-outline-main" onClick={() => onSelectStep(step.id)}>
                  <FeasibilityDot feasibility={step.feasibility} />
                  <strong>{step.title}</strong>
                  <span className={`feasibility-pill is-${step.feasibility}`}>{stepFeasibilityLabels[step.feasibility]}</span>
                  <span className={`step-status-pill is-${step.status}`}>
                    <StatusIcon status={step.status} />
                    {stepStatusLabels[step.status]}
                  </span>
                  {step.inPaperOutline && (
                    <span className="outline-tag">
                      <BookmarkCheck size={12} />主线
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  title="在该步骤下新增并行子步骤"
                  onClick={() => onAddChild(step)}
                  aria-label="新增并行子步骤"
                >
                  <Plus size={15} />
                </button>
              </div>
              {!collapsed && renderOutlineBranch(step.id, depth + 1)}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="explore-canvas-shell">
      <div className="explore-canvas-bar">
        <div className="explore-legend" aria-label="可行性图例">
          <span className="legend-item"><FeasibilityDot feasibility="high" />高可行</span>
          <span className="legend-item"><FeasibilityDot feasibility="medium" />中可行</span>
          <span className="legend-item"><FeasibilityDot feasibility="low" />低可行</span>
          <span className="legend-item"><FeasibilityDot feasibility="rejected" />不可行</span>
          <span className="legend-item"><FeasibilityDot feasibility="unknown" />待评估</span>
          {showCrossLinks && (
            <span className="legend-item legend-cross">
              <i aria-hidden="true" />跨分支关联
            </span>
          )}
          {layout.hiddenByFilterCount > 0 && (
            <span className="legend-muted">当前筛选已隐藏 {layout.hiddenByFilterCount} 个节点</span>
          )}
        </div>
        <div className="explore-view-controls">
          {viewMode === "tree" && (
            <>
              <button type="button" className="icon-button" onClick={() => zoomBy(0.85)} title="缩小" aria-label="缩小">
                <ZoomOut size={16} />
              </button>
              <span className="zoom-readout">{Math.round(transform.zoom * 100)}%</span>
              <button type="button" className="icon-button" onClick={() => zoomBy(1.18)} title="放大" aria-label="放大">
                <ZoomIn size={16} />
              </button>
              <button type="button" className="button ghost explore-mini-btn" onClick={fitToView} title="适应画布">
                <Maximize2 size={14} />适应画布
              </button>
              <button
                type="button"
                className="button ghost explore-mini-btn"
                onClick={() => onOrientationChange(orientation === "lr" ? "tb" : "lr")}
                title="切换树方向"
              >
                <GitBranch size={14} />{orientation === "lr" ? "横向展开" : "纵向展开"}
              </button>
            </>
          )}
          <button
            type="button"
            className={`button toggle explore-mini-btn ${viewMode === "outline" ? "active" : ""}`}
            onClick={() => onViewModeChange(viewMode === "tree" ? "outline" : "tree")}
          >
            {viewMode === "tree" ? <><ListTree size={14} />大纲视图</> : <><GitBranch size={14} />树图视图</>}
          </button>
        </div>
      </div>

      {viewMode === "outline" ? (
        <div className="explore-outline-wrap">
          <div className="explore-outline-root">
            <div>
              <span className="status-badge">{topicStatusLabels[topic.status]}</span>
              <strong>{topic.title}</strong>
            </div>
            <div className="explore-outline-root-actions">
              <button type="button" className="button secondary explore-mini-btn" onClick={() => onAddChild(null)}>
                <Plus size={14} />新增根步骤
              </button>
              <button type="button" className="button ghost explore-mini-btn" onClick={onEditTopic}>
                编辑题目
              </button>
            </div>
          </div>
          {steps.length === 0 ? (
            <div className="explore-canvas-empty">
              <p>还没有拆解研究步骤。点击「新增根步骤」或让外部 AI 通过 MCP 调用 `add_child_steps` 写入并行研究路线。</p>
            </div>
          ) : (
            renderOutlineBranch(TOPIC_ROOT_ID, 0)
          )}
        </div>
      ) : (
        <div
          ref={viewportRef}
          className={`explore-viewport ${dragging ? "dragging" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUpOrCancel}
          onPointerCancel={onPointerUpOrCancel}
        >
          <div
            className="explore-world"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.zoom})`,
            }}
          >
            <svg className="explore-svg-layer" width={layout.width} height={layout.height} aria-hidden="true">
              {layout.edges.map((edge) => {
                const active = highlightedIds ? highlightedIds.has(edge.source) && highlightedIds.has(edge.target) : false;
                const dimmed = Boolean(highlightedIds) && !active;
                return (
                  <path
                    key={edge.id}
                    d={edge.path}
                    className={`explore-edge is-${edge.feasibility} ${edge.pruned ? "pruned" : ""} ${active ? "highlighted" : ""} ${dimmed ? "dimmed" : ""}`}
                  />
                );
              })}
              {showCrossLinks &&
                layout.crossEdges.map((edge) => (
                  <g key={edge.id} className="explore-cross-group">
                    <path d={edge.path} className="explore-cross-edge" />
                    <text x={edge.mx} y={edge.my - 5} textAnchor="middle" className="explore-cross-label">
                      {edge.label}
                    </text>
                  </g>
                ))}
            </svg>

            {layout.nodes.map((node) => {
              if (node.kind === "topic") {
                return (
                  <article
                    key={node.id}
                    className="explore-node-card is-topic"
                    style={{ left: node.x, top: node.y, width: node.width, minHeight: node.height }}
                  >
                    <div className="explore-node-head">
                      <span className="topic-pill">{topicStatusLabels[topic.status]}</span>
                      {topic.targetVenue && <small className="node-venue">{topic.targetVenue}</small>}
                    </div>
                    <h3 title={topic.title} onClick={onEditTopic}>
                      {topic.title}
                    </h3>
                    <p className="explore-node-preview">
                      {stripPreviewNoise(topic.summary) || "论文探索根节点 · 点击新增首层并行研究步骤"}
                    </p>
                    <div className="explore-node-foot">
                      <span>{steps.length} 个步骤</span>
                      <div className="explore-node-actions">
                        <button
                          type="button"
                          className="node-action-btn"
                          title="在题目下新增并行根步骤"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddChild(null);
                          }}
                        >
                          <Plus size={13} />加步骤
                        </button>
                        {node.childCount > 0 && (
                          <button
                            type="button"
                            className="node-action-btn"
                            title={node.collapsed ? "展开子树" : "折叠子树"}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleCollapse(node.id);
                            }}
                          >
                            {node.collapsed ? `+${node.hiddenDescendantCount}` : <ChevronDown size={13} />}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              }

              const step = node.step!;
              const selected = selectedStepId === step.id;
              const matched = normalizedQuery.length > 0 && step.title.toLowerCase().includes(normalizedQuery);
              const dimmed =
                (Boolean(highlightedIds) && !highlightedIds!.has(step.id)) ||
                (normalizedQuery.length > 0 && !matched);
              const previewText =
                stripPreviewNoise(step.result) || stripPreviewNoise(step.goal) || stripPreviewNoise(step.plan) || "点击查看实验步骤与结论";

              return (
                <article
                  key={step.id}
                  className={`explore-node-card is-step ${selected ? "selected" : ""} ${matched ? "matched" : ""} ${dimmed ? "dimmed" : ""}`}
                  data-feasibility={step.feasibility}
                  data-pruned={step.decision === "prune" ? "true" : "false"}
                  style={{ left: node.x, top: node.y, width: node.width, minHeight: node.height }}
                  onClick={() => onSelectStep(step.id)}
                >
                  <div className="explore-node-head">
                    <span className={`feasibility-pill is-${step.feasibility}`}>
                      {stepFeasibilityLabels[step.feasibility]}
                      {step.feasibilityBy === "ai" && <em>AI</em>}
                    </span>
                    <span className={`step-status-pill is-${step.status}`}>
                      <StatusIcon status={step.status} />
                      {stepStatusLabels[step.status]}
                    </span>
                  </div>
                  <h4 title={step.title}>{step.title}</h4>
                  <p className="explore-node-preview">{previewText}</p>
                  <div className="explore-node-foot">
                    <div className="explore-node-badges">
                      {step.inPaperOutline && (
                        <span className="outline-tag" title="已纳入论文主线">
                          <BookmarkCheck size={11} />主线
                        </span>
                      )}
                      {step.decision === "prune" && (
                        <span className="decision-tag is-prune">
                          <Scissors size={11} />已剪枝
                        </span>
                      )}
                      {step.decision === "expand" && <span className="decision-tag is-expand">{stepDecisionLabels.expand}</span>}
                      {(step.attachmentCount ?? 0) > 0 && (
                        <span className="att-tag" title={`${step.attachmentCount} 个附件`}>
                          <Paperclip size={11} />{step.attachmentCount}
                        </span>
                      )}
                    </div>
                    <div className="explore-node-actions">
                      <button
                        type="button"
                        className="node-icon-btn"
                        title="新增并行子步骤"
                        aria-label="新增并行子步骤"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddChild(step);
                        }}
                      >
                        <Plus size={13} />
                      </button>
                      {node.childCount > 0 && (
                        <button
                          type="button"
                          className="node-action-btn"
                          title={node.collapsed ? `展开 (${node.hiddenDescendantCount})` : "折叠子树"}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleCollapse(step.id);
                          }}
                        >
                          {node.collapsed ? `+${node.hiddenDescendantCount}` : <ChevronDown size={13} />}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {steps.length === 0 && (
            <div className="explore-floating-hint">
              <XCircle size={15} style={{ display: "none" }} />
              <span>题目已建好：可点击节点上的「+ 加步骤」添加第一批并行研究步骤，或让外部 AI 通过 MCP 调用 add_child_steps。</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
