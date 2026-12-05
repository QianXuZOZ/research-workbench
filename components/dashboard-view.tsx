"use client";

import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Award, BookOpenText, CalendarClock, CalendarRange, CheckCircle2, ChevronRight, CircleDot, ClipboardCheck, Clock3, Inbox, ListTodo, Plus, Sparkles, Zap } from "lucide-react";
import { formatDate } from "@/lib/client-api";
import type { DashboardData } from "@/lib/dashboard-data";
import { getStatusLabel, moduleLabels, taskPriorityLabel } from "@/lib/module-config";
import { PageHeader } from "@/components/page-header";
import { TelemetryPanel } from "@/components/telemetry-panel";

function Distribution({ title, type, items, href }: { title: string; type: "projects" | "papers" | "patents"; items: { status: string; count: number }[]; href: string }) {
  const total = items.reduce((sum, item) => sum + Number(item.count), 0);
  return (
    <div className="distribution">
      <div className="section-row"><h3>{title}</h3><Link href={href}>查看全部 <ArrowUpRight size={15} /></Link></div>
      <div className="distribution-bar" aria-label={`${title}阶段分布`}>
        {items.map((item) => <span key={item.status} style={{ flexGrow: item.count }} title={`${getStatusLabel(type, item.status)}：${item.count}`} />)}
      </div>
      <div className="distribution-legend">
        {items.length ? items.slice(0, 4).map((item) => (
          <span key={item.status}><i />{getStatusLabel(type, item.status)}<strong>{item.count}</strong></span>
        )) : <span>暂无记录</span>}
      </div>
      <div className="distribution-total"><strong>{total}</strong><span>当前记录</span></div>
    </div>
  );
}

export function DashboardView({ initialData: data }: { initialData: DashboardData }) {
  const overdue = Number(data.taskCounts.overdue ?? 0);
  const week = Number(data.taskCounts.due_week ?? 0);
  const done = Number(data.taskCounts.done ?? 0);
  const total = Number(data.taskCounts.total ?? 0);
  const completion = total ? Math.round((done / total) * 100) : 0;

  return (
    <div className="dashboard-page">
      <PageHeader
        title="今天从哪里推进？"
        description={`${new Intl.DateTimeFormat("zh-CN", { timeZone: data.timezone, year: "numeric", month: "long", day: "numeric", weekday: "long" }).format(new Date())} · 先处理风险，再推进产出。`}
        actions={
          <>
            <Link className="button secondary" href="/literature?import=1"><BookOpenText size={16} />导入文献</Link>
            <Link className="button primary" href="/tasks?new=1"><Plus size={16} />新建任务</Link>
          </>
        }
      />

      <section className="quick-capture-panel workflow-entry-panel" aria-label="研究工作流">
        <div><strong>研究工作流</strong><span>捕捉 → 今日推进 → 周期复盘</span></div>
        <nav>
          <Link href="/focus"><CalendarRange size={17} />今日</Link>
          <Link href="/inbox"><Inbox size={17} />收集箱</Link>
          <Link href="/tasks"><ListTodo size={17} />任务</Link>
          <Link href="/reviews"><ClipboardCheck size={17} />周复盘</Link>
        </nav>
      </section>

      <section className="attention-deck" aria-label="今日关注">
        <div className={`attention-main ${overdue ? "danger" : "clear"}`}>
          <div className="attention-icon">{overdue ? <AlertTriangle size={25} /> : <CheckCircle2 size={25} />}</div>
          <div><p>{overdue ? "需要立即处理" : "当前没有逾期"}</p><strong>{overdue}</strong><span>项逾期任务</span></div>
          <Link href="/tasks?filter=overdue">检查任务 <ChevronRight size={16} /></Link>
        </div>
        <div className="attention-metric"><CalendarClock size={19} /><div><strong>{week}</strong><span>未来 7 天到期</span></div></div>
        <div className="attention-metric"><Zap size={19} /><div><strong>{completion}%</strong><span>全部任务完成率</span></div><div className="mini-progress"><i style={{ width: `${completion}%` }} /></div></div>
        <div className="attention-metric"><Award size={19} /><div><strong>{data.promotion?.progress ?? 0}%</strong><span>晋升指标完成度</span></div>{Boolean(data.promotion?.requiredGaps) && <em>{data.promotion?.requiredGaps} 个必达缺口</em>}</div>
      </section>

      <div className="dashboard-grid">
        <section className="timeline-panel">
          <div className="section-row"><div><h2>近期节点</h2><p>截止时间与优先级合并排序</p></div><Link href="/tasks">任务中心 <ArrowUpRight size={15} /></Link></div>
          <div className="timeline-list">
            {data.upcoming.length ? data.upcoming.map((task) => {
              const due = String(task.due_at ?? "");
              const isOverdue = Boolean(due && due < data.today);
              const entityType = task.entity_type ? String(task.entity_type) : "";
              const entityTitle = task.entityTitle ? String(task.entityTitle) : "";
              const entityLabel = entityType ? (moduleLabels[entityType] ?? entityType) : "独立任务";
              const scopeLabel = entityTitle ? `${entityLabel} · ${entityTitle}` : entityLabel;
              const priority = String(task.priority ?? "medium");
              return (
                <div className={`timeline-item ${isOverdue ? "overdue" : ""}`} key={String(task.id)}>
                  <span className="timeline-node"><CircleDot size={16} /></span>
                  <div className="timeline-date"><strong>{formatDate(due)}</strong><span>{isOverdue ? "已逾期" : String(task.kind) === "milestone" ? "里程碑" : "任务"}</span></div>
                  <div className="timeline-content">
                    <strong>{String(task.title)}</strong>
                    <div className="timeline-meta">
                      <span>{scopeLabel}</span>
                      <span>{taskPriorityLabel[priority] ?? priority}优先级</span>
                    </div>
                  </div>
                  <span className={`status-badge priority-${priority}`}>{String(task.progress)}%</span>
                </div>
              );
            }) : <div className="inline-empty"><Sparkles size={22} /><p>未来一周没有到期事项，可以安排下一步研究。</p></div>}
          </div>
        </section>

        <aside className="risk-panel">
          <div className="section-row"><div><h2>项目风险</h2><p>需要关注的在研项目</p></div><Link href="/projects">管理</Link></div>
          <div className="risk-list">
            {data.riskyProjects.length ? data.riskyProjects.map((project) => (
              <Link href={`/projects/${project.id}`} key={String(project.id)}>
                <span className={`risk-signal ${project.risk}`} />
                <div><strong>{String(project.title)}</strong><span>{project.end_date ? `${formatDate(String(project.end_date))} 截止` : "未设截止日期"}</span></div>
                <b>{String(project.progress)}%</b>
              </Link>
            )) : <div className="inline-empty compact"><CheckCircle2 size={20} /><p>没有高风险项目</p></div>}
          </div>
          <div className="output-summary"><p>本年度成果</p><div><span><strong>{data.outputs.papers}</strong>发表论文</span><span><strong>{data.outputs.patents}</strong>授权专利</span><span><strong>{data.outputs.completedProjects}</strong>结项项目</span></div></div>
        </aside>
      </div>

      <section className="pipeline-section">
        <div className="section-row"><div><h2>科研管线</h2><p>从在研项目到成果沉淀的实时截面</p></div></div>
        <div className="pipeline-grid">
          <Distribution title="项目" type="projects" items={data.projectStats} href="/projects" />
          <Distribution title="论文" type="papers" items={data.paperStats} href="/papers" />
          <Distribution title="专利" type="patents" items={data.patentStats} href="/patents" />
        </div>
      </section>

      <TelemetryPanel telemetry={data.telemetry} />

      <div className="dashboard-lower">
        <section className="promotion-snapshot">
          <div className="section-row"><div><h2>{data.promotion?.title ?? "晋升指标"}</h2><p>{data.promotion ? "仅统计符合口径的成果证据" : "建立一个评审周期以查看差距"}</p></div><Link href="/promotion">打开指标看板 <ArrowUpRight size={15} /></Link></div>
          {data.promotion ? (
            <div className="metric-snapshot">
              {data.promotion.metrics.slice(0, 4).map((metric) => {
                const sourceType = String(metric.source_type ?? "manual");
                const filterLabel = typeof metric.filterLabel === "string" ? metric.filterLabel : "";
                const inProgressCount = Number(metric.inProgressCount ?? 0);
                return (
                  <div key={String(metric.id)}>
                    <div>
                      <span className="metric-snapshot-title">
                        <strong>{String(metric.name)}</strong>
                        {sourceType !== "manual" && filterLabel && <em className="metric-scope-tag">{filterLabel}</em>}
                      </span>
                      <span>{Number(metric.current)} / {Number(metric.target)}</span>
                    </div>
                    <div className="progress-track"><i style={{ width: `${Math.round(Number(metric.ratio) * 100)}%` }} /></div>
                    {inProgressCount > 0 && <p className="metric-snapshot-note">另有 {inProgressCount} 项进行中，未计入完成数</p>}
                  </div>
                );
              })}
            </div>
          ) : <div className="inline-empty"><Award size={22} /><p>尚未设置晋升指标</p></div>}
        </section>

        <section className="activity-feed">
          <div className="section-row"><div><h2>最近动态</h2><p>工作台中的关键变更</p></div></div>
          <div>
            {data.activity.length ? data.activity.map((item) => {
              const action = String(item.action ?? "");
              const entityType = item.entity_type ? String(item.entity_type) : "";
              const entityId = item.entity_id ? String(item.entity_id) : "";
              const href = action !== "delete" && entityType && entityId
                ? (entityType === "tasks" ? "/tasks" : entityType === "inbox" ? "/inbox" : entityType === "reviews" ? "/reviews" : entityType === "promotion" ? "/promotion" : `/${entityType}/${entityId}`)
                : null;
              const inner = (
                <>
                  <span><Clock3 size={15} /></span>
                  <div><strong>{String(item.summary)}</strong><time>{formatDate(String(item.created_at), true)}</time></div>
                </>
              );
              return href ? <Link className="activity-row" key={String(item.id)} href={href}>{inner}</Link> : <div className="activity-row" key={String(item.id)}>{inner}</div>;
            }) : <div className="inline-empty compact"><ListTodo size={20} /><p>操作记录会显示在这里</p></div>}
          </div>
        </section>
      </div>
    </div>
  );
}
