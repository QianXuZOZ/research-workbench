import { sqlite } from "@/lib/db";
import type { VenueType } from "@/lib/bibtex";
import { ServiceError, normalizeDoi, normalizeTitle } from "@/lib/utils";

export type LookedUpLiterature = {
  title: string;
  authors: string;
  venue: string;
  venueType: VenueType;
  year: number | null;
  doi: string | null;
  url: string;
  abstract: string;
  keywords: string;
};

export type LiteratureLookupResult = {
  source: "crossref" | "arxiv";
  identifier: string;
  item: LookedUpLiterature;
  duplicateId: string | null;
  duplicateArchived: boolean;
};

export function detectLiteratureIdentifier(raw: string): { kind: "doi" | "arxiv"; value: string } | null {
  const input = raw.trim();
  if (!input) return null;

  const doiUrl = input.match(/^https?:\/\/(?:dx\.)?doi\.org\/(10\.\d{4,9}\/[^\s#?]+)/i);
  if (doiUrl) {
    return { kind: "doi", value: doiUrl[1].replace(/[.,;)\]]+$/, "") };
  }
  const doiPrefix = input.match(/^doi:\s*(10\.\d{4,9}\/[^\s]+)$/i);
  if (doiPrefix) {
    return { kind: "doi", value: doiPrefix[1].replace(/[.,;)\]]+$/, "") };
  }
  const bareDoi = input.match(/^(10\.\d{4,9}\/[^\s]+)$/);
  if (bareDoi) {
    return { kind: "doi", value: bareDoi[1].replace(/[.,;)\]]+$/, "") };
  }

  const arxivUrl = input.match(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\/([a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?|\d{4}\.\d{4,5}(?:v\d+)?)(?:\.pdf)?/i);
  if (arxivUrl) {
    return { kind: "arxiv", value: arxivUrl[1] };
  }
  const arxivPrefix = input.match(/^arxiv:\s*([a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?|\d{4}\.\d{4,5}(?:v\d+)?)$/i);
  if (arxivPrefix) {
    return { kind: "arxiv", value: arxivPrefix[1] };
  }
  const bareArxiv = input.match(/^(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)$/i);
  if (bareArxiv) {
    return { kind: "arxiv", value: bareArxiv[1] };
  }

  return null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function stripTags(text: string): string {
  return decodeXmlEntities(text.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function mapCrossrefType(type: unknown): VenueType {
  const t = typeof type === "string" ? type.toLowerCase() : "";
  if (t === "journal-article") return "journal";
  if (t === "proceedings-article" || t === "proceedings") return "conference";
  if (t === "posted-content") return "preprint";
  if (t === "book" || t === "book-chapter" || t === "monograph") return "book";
  if (t === "dissertation") return "thesis";
  return "other";
}

export function parseCrossrefWork(work: Record<string, unknown>): LookedUpLiterature {
  const titles = Array.isArray(work.title) ? work.title : [];
  const title = stripTags(String(titles[0] ?? "")).trim();
  const authorsRaw = Array.isArray(work.author) ? (work.author as Record<string, unknown>[]) : [];
  const authors = authorsRaw
    .map((a) => {
      const family = String(a.family ?? "").trim();
      const given = String(a.given ?? "").trim();
      if (family && given) return `${family}, ${given}`;
      return family || given || String(a.name ?? "").trim();
    })
    .filter(Boolean)
    .join("; ");

  const containers = Array.isArray(work["container-title"]) ? work["container-title"] : [];
  const venue = stripTags(String(containers[0] ?? work.publisher ?? "")).trim();

  const dateSource =
    (work["published-print"] as { "date-parts"?: unknown[][] } | undefined)
    ?? (work["published-online"] as { "date-parts"?: unknown[][] } | undefined)
    ?? (work.issued as { "date-parts"?: unknown[][] } | undefined)
    ?? (work.created as { "date-parts"?: unknown[][] } | undefined);
  const rawYear = Number(dateSource?.["date-parts"]?.[0]?.[0]);
  const year = Number.isInteger(rawYear) && rawYear >= 1800 && rawYear <= 2200 ? rawYear : null;

  const doi = normalizeDoi(typeof work.DOI === "string" ? work.DOI : null);
  const url = typeof work.URL === "string" ? work.URL : doi ? `https://doi.org/${doi}` : "";
  const abstract = typeof work.abstract === "string" ? stripTags(work.abstract) : "";
  const subjects = Array.isArray(work.subject) ? work.subject.map((s) => String(s).trim()).filter(Boolean) : [];

  return {
    title,
    authors,
    venue,
    venueType: mapCrossrefType(work.type),
    year,
    doi,
    url,
    abstract,
    keywords: subjects.slice(0, 8).join("; "),
  };
}

export function parseArxivAtom(xml: string, arxivId: string): LookedUpLiterature {
  const entryMatch = xml.match(/<entry\b[^>]*>([\s\S]*?)<\/entry>/i);
  if (!entryMatch) {
    throw new ServiceError(`未在 arXiv 找到编号 ${arxivId}`, 404, "LOOKUP_NOT_FOUND");
  }
  const entry = entryMatch[1];

  const extractTag = (tag: string) => {
    const m = entry.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
    return m ? stripTags(m[1]) : "";
  };

  const title = extractTag("title");
  if (!title) {
    throw new ServiceError(`未在 arXiv 找到有效标题 (${arxivId})`, 404, "LOOKUP_NOT_FOUND");
  }

  const authors = [...entry.matchAll(/<author\b[^>]*>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)]
    .map((m) => stripTags(m[1]))
    .filter(Boolean)
    .join("; ");

  const published = extractTag("published");
  const yearMatch = published.match(/^(\d{4})/);
  const year = yearMatch ? Number(yearMatch[1]) : null;

  const doi = normalizeDoi(extractTag("arxiv:doi") || null);
  const idUrl = extractTag("id");
  const cleanId = arxivId.replace(/v\d+$/i, "");
  const url = idUrl && idUrl.startsWith("http") ? idUrl : `https://arxiv.org/abs/${cleanId}`;
  const abstract = extractTag("summary");
  const journalRef = extractTag("arxiv:journal_ref");

  const categories = [...entry.matchAll(/<category\b[^>]*term="([^"]+)"/gi)]
    .map((m) => m[1].trim())
    .filter(Boolean);

  return {
    title,
    authors,
    venue: journalRef || `arXiv:${cleanId}`,
    venueType: journalRef ? "journal" : "preprint",
    year,
    doi,
    url,
    abstract,
    keywords: [...new Set(categories)].slice(0, 8).join("; "),
  };
}

function findExistingDuplicate(item: LookedUpLiterature): { duplicateId: string | null; duplicateArchived: boolean } {
  const targetDoi = normalizeDoi(item.doi);
  if (targetDoi) {
    const byDoi = sqlite
      .prepare("SELECT id, archived_at FROM literature_items WHERE doi = ? LIMIT 1")
      .get(targetDoi) as { id: string; archived_at: string | null } | undefined;
    if (byDoi) {
      return { duplicateId: byDoi.id, duplicateArchived: Boolean(byDoi.archived_at) };
    }
  }

  const targetTitle = normalizeTitle(item.title);
  if (!targetTitle) return { duplicateId: null, duplicateArchived: false };

  const candidates = (item.year
    ? sqlite.prepare("SELECT id, title, year, archived_at FROM literature_items WHERE year IS NULL OR year = ?").all(item.year)
    : sqlite.prepare("SELECT id, title, year, archived_at FROM literature_items").all()
  ) as { id: string; title: string; year: number | null; archived_at: string | null }[];

  for (const row of candidates) {
    if (normalizeTitle(row.title) === targetTitle && (!item.year || !row.year || row.year === item.year)) {
      return { duplicateId: row.id, duplicateArchived: Boolean(row.archived_at) };
    }
  }
  return { duplicateId: null, duplicateArchived: false };
}

function buildCrossrefUserAgent(): string {
  const envEmail = process.env.ADMIN_EMAIL?.trim();
  const dbEmail = !envEmail
    ? (sqlite.prepare("SELECT email FROM admins LIMIT 1").get() as { email?: string } | undefined)?.email?.trim()
    : undefined;
  const candidate = envEmail || dbEmail || "";
  if (
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(candidate)
    && !/(?:localhost|\.local|\.test|example\.com)$/i.test(candidate)
  ) {
    return `ResearchWorkbench/1.0 (mailto:${candidate})`;
  }
  return "ResearchWorkbench/1.0";
}

export async function lookupLiteratureMetadata(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LiteratureLookupResult> {
  const detected = detectLiteratureIdentifier(query);
  if (!detected) {
    throw new ServiceError("请输入有效的 DOI（如 10.1109/...）或 arXiv 编号 / 链接", 400, "INVALID_IDENTIFIER");
  }

  let source: "crossref" | "arxiv";
  let item: LookedUpLiterature;

  if (detected.kind === "doi") {
    source = "crossref";
    const endpoint = `https://api.crossref.org/works/${encodeURIComponent(detected.value)}`;
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        headers: { Accept: "application/json", "User-Agent": buildCrossrefUserAgent() },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceError("Crossref 元数据服务请求超时或不可达", 502, "LOOKUP_NETWORK_ERROR");
    }
    if (response.status === 404) {
      throw new ServiceError(`未在 Crossref 找到 DOI：${detected.value}`, 404, "LOOKUP_NOT_FOUND");
    }
    if (!response.ok) {
      throw new ServiceError(`Crossref 返回异常状态 (${response.status})`, 502, "LOOKUP_UPSTREAM_ERROR");
    }
    const payload = (await response.json()) as { message?: Record<string, unknown> };
    if (!payload.message) {
      throw new ServiceError("Crossref 响应缺少元数据", 502, "LOOKUP_UPSTREAM_ERROR");
    }
    item = parseCrossrefWork(payload.message);
    if (!item.doi) item.doi = normalizeDoi(detected.value);
    if (!item.title) {
      throw new ServiceError("Crossref 记录缺少标题", 422, "LOOKUP_INCOMPLETE");
    }
  } else {
    source = "arxiv";
    const endpoint = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(detected.value)}`;
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        headers: { Accept: "application/atom+xml, application/xml, text/xml", "User-Agent": "ResearchWorkbench/1.0" },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceError("arXiv 元数据服务请求超时或不可达", 502, "LOOKUP_NETWORK_ERROR");
    }
    if (!response.ok) {
      throw new ServiceError(`arXiv 返回异常状态 (${response.status})`, 502, "LOOKUP_UPSTREAM_ERROR");
    }
    const xml = await response.text();
    item = parseArxivAtom(xml, detected.value);
  }

  const dup = findExistingDuplicate(item);
  return {
    source,
    identifier: detected.value,
    item,
    duplicateId: dup.duplicateId,
    duplicateArchived: dup.duplicateArchived,
  };
}
