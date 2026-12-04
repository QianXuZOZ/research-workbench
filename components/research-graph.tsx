"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Beaker, Boxes, FlaskConical, Lightbulb, Network, PackageSearch, Plus, X } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { getStatusLabel } from "@/lib/module-config";

type NodeItem = Record<string, unknown> & { id: string; title: string };
type Stage = { key: string; label: string; path: string; items: NodeItem[] };
type GraphData = {
  projects: { id: string; title: string; status: string; progress: number; risk: string }[];
  project: { id: string; title: string; status: string; progress: number; risk: string; summary?: string | null } | null;
  stages: Stage[];
  edges: { source: string; target: string; relation: string }[];
};

const icons = { questions: Lightbulb, hypotheses: Network, experiments: FlaskConical, runs: Beaker, findings: Boxes, artifacts: PackageSearch } as const;

export function ResearchGraph() {
  const [data, setData] = useState<GraphData | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const query = selectedProjectId ? `?projectId=${encodeURIComponent(selectedProjectId)}` : "";
    apiFetch<GraphData>(`/api/research/graph${query}`)
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setFocusedNodeId(null);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "科研链加载失败");
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [selectedProjectId]);

  const edgeTargets = useMemo(() => new Set((data?.edges ?? []).map((edge) => edge.target)), [data]);
  const total = (data?.stages ?? []).reduce((sum, stage) => sum + stage.items.length, 0);

  const connectedNodes = useMemo(() => {
    if (!focusedNodeId || !data?.edges) return null;
    const related = new Set<string>([focusedNodeId]);
    const forward = new Map<string, string[]>();
    const backward = new Map<string, string[]>();
    for (const edge of data.edges) {
      forward.set(edge.source, [...(forward.get(edge.source) ?? []), edge.target]);
      backward.set(edge.target, [...(backward.get(edge.target) ?? []), edge.source]);
    }
    const walk = (start: string, graphMap: Map<string, string[]>) => {
      const queue = [start];
      while (queue.length) {
        const current = queue.shift()!;
        for (const next of graphMap.get(current) ?? []) {
          if (!related.has(next)) {
            related.add(next);
            queue.push(next);
          }
        }
      }
    };
    walk(focusedNodeId, forward);
    walk(focusedNodeId, backward);
    return related;
  }, [focusedNodeId, data]);

  if (loading && !data) return <div className="research-chain-skeleton"><span /><span /><span /></div>;
  const graph: GraphData = data ?? { projects: [], project: null, stages: [], edges: [] };
  const project = graph.project;
  const firstExperimentId = graph.stages.find((stage) => stage.key === "experiments")?.items[0]?.id;

  return (
    <div className="research-chain-wrap">
      {error && <p className="form-error settings-error" role="alert">{error}</p>}
      <section className="research-chain-toolbar">
        <div>
          <label htmlFor="research-project">当前项目</label>
          <select
            id="research-project"
            value={selectedProjectId ?? project?.id ?? ""}
            onChange={(e) => setSelectedProjectId(e.target.value)}
          >
            {graph.projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </div>
        {project && (
          <div className="research-project-meta">
            <span className={`status-badge status-${project.status}`}>{getStatusLabel("projects", project.status)}</span>
            <strong>{project.progress ?? 0}%</strong><span>项目进度</span>
            <strong>{total}</strong><span>科研过程记录</span>
          </div>
        )}
      </section>

      {!project ? (
        <section className="research-chain-empty">
          <h2>还没有项目</h2>
          <p>先建立项目，再从项目维度组织研究问题、假设、实验和发现。</p>
          <Link className="button primary" href="/projects?new=1"><Plus size={16} />新建项目</Link>
        </section>
      ) : (
        <>
          <section className="research-project-summary">
            <div>
              <span>项目研究链</span>
              <h2>{project.title}</h2>
              <p>{project.summary || "从研究问题开始，把假设、实验、运行结果和结论逐层串起来。"}</p>
            </div>
            <div className="page-actions">
              {focusedNodeId && (
                <button className="button secondary" onClick={() => setFocusedNodeId(null)}>
                  <X size={15} />清除上下游聚焦
                </button>
              )}
              <Link className="button secondary" href={`/questions?new=1&projectId=${project.id}`}><Plus size={16} />添加研究问题</Link>
            </div>
          </section>

          <section className="research-chain-board" aria-label="项目研究链">
            {graph.stages.map((stage, index) => {
              const Icon = icons[stage.key as keyof typeof icons] ?? Boxes;
              const addHref = stage.key === "runs"
                ? (firstExperimentId ? `/runs?new=1&experimentId=${firstExperimentId}` : "/runs?new=1")
                : `${stage.path}?new=1&projectId=${project.id}`;
              return (
                <div className="research-chain-stage" key={stage.key}>
                  <header>
                    <span><Icon size={18} /></span>
                    <div><strong>{stage.label}</strong><small>{stage.items.length} 项</small></div>
                    <Link href={stage.path}>全部</Link>
                  </header>
                  <div className="research-chain-nodes">
                    {stage.items.length ? stage.items.slice(0, 8).map((item) => {
                      const isFocused = focusedNodeId === item.id;
                      const isConnected = connectedNodes ? connectedNodes.has(item.id) : false;
                      const cls = [
                        "research-node",
                        edgeTargets.has(item.id) ? "linked" : "",
                        isFocused ? "focused" : "",
                        connectedNodes ? (isConnected ? "connected" : "dimmed") : "",
                      ].filter(Boolean).join(" ");
                      return (
                        <div className={cls} key={item.id}>
                          <Link href={`${stage.path}/${item.id}`}>
                            <strong>{item.title}</strong>
                            <small>{item.status ? getStatusLabel(stage.key, String(item.status)) : String(item.artifactType ?? "")}</small>
                          </Link>
                          <button
                            type="button"
                            className="node-focus-btn"
                            title="聚焦上下游关联链"
                            onClick={() => setFocusedNodeId(isFocused ? null : item.id)}
                          >
                            {isFocused ? "取消" : "聚焦"}
                          </button>
                        </div>
                      );
                    }) : <div className="research-stage-empty">暂无记录</div>}
                  </div>
                  <Link className="research-stage-add" href={addHref}><Plus size={14} />新增</Link>
                  {index < graph.stages.length - 1 && <span className="research-chain-arrow" aria-hidden="true"><ArrowRight size={18} /></span>}
                </div>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}
