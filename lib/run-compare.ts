export type RunComparison = {
  runs: Record<string, unknown>[];
  paramKeys: string[];
  metricKeys: string[];
  changedParamKeys: string[];
  changedMetricKeys: string[];
  bestErrorRunIds: string[];
  parsedParamsByRunId: Record<string, Record<string, string>>;
  parsedMetricsByRunId: Record<string, Record<string, string>>;
};

export function parseKeyValueMetrics(text: string | null | undefined): Record<string, string> {
  if (!text) return {};
  const trimmed = text.trim();
  if (!trimmed) return {};

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const result: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          const key = k.trim();
          if (!key) continue;
          result[key] = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
        }
        return result;
      }
    } catch {
      // Fall through to line/semicolon KV parser
    }
  }

  const out: Record<string, string> = {};
  const chunks = trimmed
    .split(/\r?\n|[;；]/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);

  for (const chunk of chunks) {
    if (/^https?:\/\//i.test(chunk) || chunk.startsWith("#")) continue;
    const match = chunk.match(/^([^:=：]{1,60}?)\s*[:=：]\s*(.+)$/);
    if (!match) continue;
    const key = match[1].trim();
    const val = match[2].trim();
    if (!key || !val || /^\/\//.test(val)) continue;
    out[key] = val;
  }

  return out;
}

export function buildRunComparison(runs: Record<string, unknown>[]): RunComparison {
  const parsedParamsByRunId: Record<string, Record<string, string>> = {};
  const parsedMetricsByRunId: Record<string, Record<string, string>> = {};
  const paramKeySet = new Set<string>();
  const metricKeySet = new Set<string>();

  for (const run of runs) {
    const id = String(run.id ?? "");
    const params = parseKeyValueMetrics(typeof run.parameters === "string" ? run.parameters : "");
    const metrics = parseKeyValueMetrics(typeof run.resultSummary === "string" ? run.resultSummary : typeof run.result_summary === "string" ? run.result_summary : "");
    parsedParamsByRunId[id] = params;
    parsedMetricsByRunId[id] = metrics;
    for (const k of Object.keys(params)) paramKeySet.add(k);
    for (const k of Object.keys(metrics)) metricKeySet.add(k);
  }

  const paramKeys = [...paramKeySet];
  const metricKeys = [...metricKeySet];

  const changedParamKeys = paramKeys.filter((key) => {
    const values = new Set(runs.map((run) => parsedParamsByRunId[String(run.id ?? "")]?.[key] ?? "—"));
    return values.size > 1;
  });

  const changedMetricKeys = metricKeys.filter((key) => {
    const values = new Set(runs.map((run) => parsedMetricsByRunId[String(run.id ?? "")]?.[key] ?? "—"));
    return values.size > 1;
  });

  const numericErrors = runs
    .map((run) => {
      const raw = run.errorMetric ?? run.error_metric;
      const num = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
      return { id: String(run.id ?? ""), num };
    })
    .filter((entry) => Number.isFinite(entry.num));

  let bestErrorRunIds: string[] = [];
  if (numericErrors.length >= 2) {
    const minVal = Math.min(...numericErrors.map((entry) => entry.num));
    bestErrorRunIds = numericErrors.filter((entry) => entry.num === minVal).map((entry) => entry.id);
  }

  return {
    runs,
    paramKeys,
    metricKeys,
    changedParamKeys,
    changedMetricKeys,
    bestErrorRunIds,
    parsedParamsByRunId,
    parsedMetricsByRunId,
  };
}
