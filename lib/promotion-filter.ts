import { getStatusLabel, modules } from "@/lib/module-config";

export const DEFAULT_PROMOTION_STATUS: Record<string, string> = {
  papers: "published",
  patents: "granted",
  projects: "completed",
  growth: "completed",
};

export const OUTCOME_PROMOTION_STATUSES: Record<string, string[]> = {
  papers: ["published", "accepted"],
  patents: ["granted"],
  projects: ["completed"],
  growth: ["completed"],
};

export const IN_PROGRESS_PROMOTION_STATUSES: Record<string, string[]> = {
  papers: ["idea", "drafting", "submitted", "revision", "accepted"],
  patents: ["drafting", "filed", "published", "examining"],
  projects: ["planning", "active", "paused"],
  growth: ["planned", "active", "paused"],
};

export type PromotionStatusOption = {
  value: string;
  label: string;
  shortLabel?: string;
};

export const PROMOTION_STATUS_PRESETS: Record<string, PromotionStatusOption[]> = {
  papers: [
    { value: "published", label: "仅已发表（默认）", shortLabel: "已发表" },
    { value: "accepted,published", label: "已录用及已发表", shortLabel: "已录用 / 已发表" },
    { value: "accepted", label: "仅已录用", shortLabel: "已录用" },
    { value: "submitted", label: "仅已投稿", shortLabel: "已投稿" },
    { value: "revision", label: "仅返修", shortLabel: "返修" },
    { value: "drafting", label: "仅撰写", shortLabel: "撰写" },
    { value: "idea", label: "仅选题", shortLabel: "选题" },
    { value: "all", label: "全部状态（含进行中）", shortLabel: "全部状态" },
  ],
  patents: [
    { value: "granted", label: "仅已授权（默认）", shortLabel: "已授权" },
    { value: "filed,published,examining,granted", label: "已申请及以上", shortLabel: "已申请及以上" },
    { value: "published,examining,granted", label: "已公开及以上", shortLabel: "已公开及以上" },
    { value: "examining", label: "仅实质审查", shortLabel: "实质审查" },
    { value: "published", label: "仅已公开", shortLabel: "已公开" },
    { value: "filed", label: "仅已申请", shortLabel: "已申请" },
    { value: "drafting", label: "仅交底撰写", shortLabel: "交底撰写" },
    { value: "all", label: "全部状态（含进行中）", shortLabel: "全部状态" },
  ],
  projects: [
    { value: "completed", label: "仅已结项（默认）", shortLabel: "已结项" },
    { value: "active,completed", label: "进行中及已结项", shortLabel: "进行中 / 已结项" },
    { value: "active", label: "仅进行中", shortLabel: "进行中" },
    { value: "planning", label: "仅筹备", shortLabel: "筹备" },
    { value: "paused", label: "仅暂停", shortLabel: "暂停" },
    { value: "all", label: "全部状态（含进行中）", shortLabel: "全部状态" },
  ],
  growth: [
    { value: "completed", label: "仅已完成（默认）", shortLabel: "已完成" },
    { value: "active,completed", label: "进行中及已完成", shortLabel: "进行中 / 已完成" },
    { value: "active", label: "仅进行中", shortLabel: "进行中" },
    { value: "planned", label: "仅计划中", shortLabel: "计划中" },
    { value: "paused", label: "仅暂停", shortLabel: "暂停" },
    { value: "all", label: "全部状态（含进行中）", shortLabel: "全部状态" },
  ],
};

export type PromotionSourceFilter = {
  status?: string;
  statuses?: string[];
  field?: string;
  category?: string;
  [key: string]: unknown;
};

export type ResolvedStatusFilter = {
  mode: "all" | "filtered";
  statuses: string[];
  isDefault: boolean;
  label: string;
  formValue: string;
};

export function parseSourceFilter(raw: unknown): PromotionSourceFilter {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      return {};
    }
  }
  return {};
}

export function normalizeStatusToken(sourceType: string, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "*" || lower === "all" || trimmed === "全部" || trimmed === "全部状态") {
    return "all";
  }
  const options = modules[sourceType]?.statusOptions ?? [];
  const labelMatch = options.find(([, label]) => label === trimmed);
  if (labelMatch) return labelMatch[0];
  return trimmed;
}

function sameStatusSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((item) => setA.has(item));
}

export function resolvePromotionStatusFilter(sourceType: string, rawFilter: unknown): ResolvedStatusFilter {
  if (sourceType === "manual" || !(sourceType in DEFAULT_PROMOTION_STATUS)) {
    return { mode: "all", statuses: [], isDefault: true, label: "手工维护", formValue: "" };
  }

  const filter = parseSourceFilter(rawFilter);
  const rawTokens: string[] = [];

  if (Array.isArray(filter.statuses)) {
    for (const item of filter.statuses) {
      if (typeof item === "string") rawTokens.push(item);
    }
  }
  if (typeof filter.status === "string") {
    for (const part of filter.status.split(/[,，]/)) {
      rawTokens.push(part);
    }
  }

  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const token of rawTokens) {
    const code = normalizeStatusToken(sourceType, token);
    if (code && !seen.has(code)) {
      seen.add(code);
      normalized.push(code);
    }
  }

  if (normalized.includes("all")) {
    return { mode: "all", statuses: [], isDefault: false, label: "全部状态", formValue: "all" };
  }

  let isDefault = false;
  let statuses = normalized;
  if (statuses.length === 0) {
    statuses = [DEFAULT_PROMOTION_STATUS[sourceType]];
    isDefault = true;
  }

  const presets = PROMOTION_STATUS_PRESETS[sourceType] ?? [];
  const matchedPreset = presets.find((preset) => {
    if (preset.value === "all") return false;
    const presetTokens = preset.value.split(",");
    return sameStatusSet(statuses, presetTokens);
  });

  if (matchedPreset) {
    return {
      mode: "filtered",
      statuses: matchedPreset.value.split(","),
      isDefault,
      label: matchedPreset.shortLabel ?? matchedPreset.label,
      formValue: matchedPreset.value,
    };
  }

  return {
    mode: "filtered",
    statuses,
    isDefault,
    label: statuses.map((s) => getStatusLabel(sourceType, s)).join(" / "),
    formValue: statuses.join(","),
  };
}

export function buildPromotionSourceFilter(
  sourceType: string,
  statusValue: string,
  existingFilter?: unknown,
): PromotionSourceFilter | null {
  if (sourceType === "manual" || !(sourceType in DEFAULT_PROMOTION_STATUS)) {
    return null;
  }

  const next = parseSourceFilter(existingFilter);
  delete next.status;
  delete next.statuses;

  const resolved = resolvePromotionStatusFilter(sourceType, statusValue ? { status: statusValue } : null);
  if (resolved.mode === "all") {
    next.status = "all";
  } else if (resolved.statuses.length === 1) {
    next.status = resolved.statuses[0];
  } else {
    next.statuses = resolved.statuses;
  }

  return next;
}

export function getInProgressStatusesForMetric(sourceType: string, resolved: ResolvedStatusFilter): string[] {
  if (resolved.mode !== "filtered" || resolved.statuses.length === 0) return [];
  const allowedOutcomes = OUTCOME_PROMOTION_STATUSES[sourceType] ?? [];
  if (!resolved.statuses.every((s) => allowedOutcomes.includes(s))) {
    return [];
  }
  return (IN_PROGRESS_PROMOTION_STATUSES[sourceType] ?? []).filter((s) => !resolved.statuses.includes(s));
}

export function getPromotionStatusOptions(sourceType: string, currentValue?: string): PromotionStatusOption[] {
  const presets = PROMOTION_STATUS_PRESETS[sourceType] ?? [];
  if (!currentValue || presets.some((p) => p.value === currentValue)) {
    return presets;
  }
  const label = currentValue
    .split(",")
    .map((s) => getStatusLabel(sourceType, s.trim()))
    .join(" / ");
  return [...presets, { value: currentValue, label }];
}
