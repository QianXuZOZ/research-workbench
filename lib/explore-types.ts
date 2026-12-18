export const TOPIC_STATUSES = ["exploring", "converged", "writing", "paused", "dropped"] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

export const STEP_STATUSES = ["todo", "running", "done", "blocked"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const STEP_FEASIBILITIES = ["unknown", "high", "medium", "low", "rejected"] as const;
export type StepFeasibility = (typeof STEP_FEASIBILITIES)[number];

export const STEP_DECISIONS = ["pending", "expand", "hold", "prune"] as const;
export type StepDecision = (typeof STEP_DECISIONS)[number];

export const CROSS_LINK_RELATIONS = [
  ["merges", "综合/合流"],
  ["inspired_by", "启发自"],
  ["depends_on", "依赖于"],
  ["contradicts", "相矛盾"],
  ["related", "相关"],
] as const;

export const topicStatusLabels: Record<TopicStatus, string> = {
  exploring: "探索中",
  converged: "已收敛",
  writing: "撰写中",
  paused: "暂停",
  dropped: "已放弃",
};

export const stepStatusLabels: Record<StepStatus, string> = {
  todo: "待测试",
  running: "测试中",
  done: "已完成",
  blocked: "受阻",
};

export const stepFeasibilityLabels: Record<StepFeasibility, string> = {
  unknown: "待评估",
  high: "高可行",
  medium: "中可行",
  low: "低可行",
  rejected: "不可行",
};

export const stepDecisionLabels: Record<StepDecision, string> = {
  pending: "待决定",
  expand: "继续深入",
  hold: "暂存备用",
  prune: "剪枝放弃",
};

export const crossLinkRelationLabels: Record<string, string> = Object.fromEntries(CROSS_LINK_RELATIONS);

export type ExploreFilterMode = "all" | "active" | "promising";
export type ExploreOrientation = "lr" | "tb";

export interface TopicStats {
  total: number;
  high: number;
  medium: number;
  low: number;
  rejected: number;
  unknown: number;
  done: number;
  pruned: number;
  inOutline: number;
}

export interface ResearchTopic {
  id: string;
  title: string;
  status: TopicStatus;
  summary: string | null;
  background: string | null;
  targetVenue: string | null;
  keywords: string | null;
  notes: string | null;
  linkedPaperId: string | null;
  linkedProjectId: string | null;
  linkedPaperTitle?: string | null;
  linkedProjectTitle?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface TopicListItem extends ResearchTopic {
  stats: TopicStats;
}

export interface ResearchStep {
  id: string;
  topicId: string;
  parentId: string | null;
  sortOrder: number;
  title: string;
  goal: string | null;
  plan?: string | null;
  successCriteria?: string | null;
  status: StepStatus;
  result?: string | null;
  feasibility: StepFeasibility;
  feasibilityReason: string | null;
  feasibilityBy: "user" | "ai" | null;
  decision: StepDecision;
  evidence?: string | null;
  inPaperOutline: boolean;
  outlineSection: string | null;
  createdBy: "user" | "ai";
  createdAt: string;
  updatedAt: string;
  attachmentCount?: number;
  hasPlan?: boolean;
  hasResult?: boolean;
}

export interface StepAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  sha256: string;
  label: string | null;
  createdAt: string;
  downloadUrl: string;
  previewUrl: string | null;
}

export interface StepLink {
  id: string;
  sourceType: string;
  sourceId: string;
  targetType: string;
  targetId: string;
  relation: string;
  createdAt: string;
  direction?: "outgoing" | "incoming";
  other?: { type: string; id: string; title: string; path: string | null };
}

export interface StepRevision {
  id: string;
  actor: string;
  snapshot: string;
  createdAt: string;
}

export interface TopicTreeData {
  topic: ResearchTopic & { attachments: StepAttachment[] };
  steps: ResearchStep[];
  links: StepLink[];
  summary: TopicStats;
}

export interface StepContextData {
  topic: { id: string; title: string; status: TopicStatus; targetVenue: string | null; summary: string | null };
  step: ResearchStep;
  ancestors: {
    id: string;
    title: string;
    goal: string | null;
    feasibility: StepFeasibility;
    decision: StepDecision;
    status: StepStatus;
    result: string | null;
  }[];
  siblings: {
    id: string;
    title: string;
    goal: string | null;
    status: StepStatus;
    feasibility: StepFeasibility;
    feasibilityReason: string | null;
    decision: StepDecision;
    result: string | null;
  }[];
  children: ResearchStep[];
  rejectedLessons: {
    id: string;
    title: string;
    parentId: string | null;
    feasibility: StepFeasibility;
    decision: StepDecision;
    feasibilityReason: string | null;
    resultSnippet: string | null;
  }[];
  attachments: StepAttachment[];
  links: StepLink[];
  revisions: StepRevision[];
}

/**
 * Build a readable Markdown outline for a paper exploration topic.
 * Prefers steps explicitly flagged `inPaperOutline`; falls back to high/medium feasibility steps.
 */
export function buildTopicOutlineMarkdown(topic: Pick<ResearchTopic, "title" | "targetVenue" | "summary" | "background">, steps: ResearchStep[]): string {
  const marked = steps.filter((step) => step.inPaperOutline);
  const selected = marked.length > 0
    ? marked
    : steps.filter((step) => (step.feasibility === "high" || step.feasibility === "medium") && step.decision !== "prune");

  const lines: string[] = [`# ${topic.title}`, ""];
  if (topic.targetVenue) lines.push(`- **目标期刊 / 会议**：${topic.targetVenue}`);
  if (topic.summary) lines.push(`- **选题摘要**：${topic.summary}`);
  if (topic.targetVenue || topic.summary) lines.push("");

  if (topic.background) {
    lines.push("## 研究背景", "", topic.background, "");
  }

  lines.push(marked.length > 0 ? "## 纳入论文主线的研究步骤" : "## 高/中可行性研究路径", "");

  if (selected.length === 0) {
    lines.push("暂无纳入论文主线或中高可行性的步骤。", "");
    return lines.join("\n");
  }

  const bySection = new Map<string, ResearchStep[]>();
  for (const step of selected) {
    const section = step.outlineSection?.trim() || "未分节";
    const bucket = bySection.get(section) ?? [];
    bucket.push(step);
    bySection.set(section, bucket);
  }

  for (const [section, sectionSteps] of bySection) {
    if (bySection.size > 1 || section !== "未分节") {
      lines.push(`### ${section}`, "");
    }
    for (const step of sectionSteps) {
      lines.push(`#### ${step.title}（${stepFeasibilityLabels[step.feasibility]} · ${stepStatusLabels[step.status]}）`, "");
      if (step.goal) lines.push(`- **验证目标**：${step.goal}`);
      if (step.plan) lines.push(`- **实验步骤**：\n\n${step.plan}`);
      if (step.result) lines.push(`- **测试结论**：\n\n${step.result}`);
      if (step.feasibilityReason) lines.push(`- **可行性依据**：${step.feasibilityReason}`);
      if (step.evidence) lines.push(`- **证据指针**：${step.evidence}`);
      lines.push("");
    }
  }

  return lines.join("\n");
}
