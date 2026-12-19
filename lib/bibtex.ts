import { sqlite } from "@/lib/db";
import { normalizeDoi, normalizeTitle } from "@/lib/utils";

export type VenueType = "journal" | "conference" | "preprint" | "book" | "thesis" | "other";

export type BibEntry = {
  key: string;
  type: string;
  venueType: VenueType;
  title: string;
  authors: string;
  venue: string;
  year: number | null;
  doi: string | null;
  url: string;
  abstract: string;
  keywords: string;
  raw: string;
};

function mapVenueType(entryType: string): VenueType {
  if (entryType === "article") return "journal";
  if (["inproceedings", "conference", "proceedings"].includes(entryType)) return "conference";
  if (["book", "inbook", "incollection"].includes(entryType)) return "book";
  if (["phdthesis", "mastersthesis"].includes(entryType)) return "thesis";
  if (entryType === "unpublished" || entryType === "misc") return "preprint";
  return "other";
}

function unwrap(value: string) {
  const trimmed = value.trim().replace(/,$/, "").trim();
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function readBalancedBraces(input: string, openIndex: number): number {
  let depth = 1;
  let i = openIndex + 1;
  while (i < input.length && depth > 0) {
    if (input[i] === "\\" && i + 1 < input.length) {
      i += 2;
      continue;
    }
    if (input[i] === "{") depth += 1;
    else if (input[i] === "}") depth -= 1;
    if (depth === 0) return i;
    i += 1;
  }
  return -1;
}

/**
 * Strip BibTeX capitalization-protection braces (e.g. `{IBR}`) while preserving
 * LaTeX math spans (`$V_{dc}$`, `$\frac{dP}{dt}$`) and bare LaTeX script/command braces.
 */
export function cleanBibtexField(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input[i];

    // Preserve inline LaTeX math `$ ... $` verbatim
    if (ch === "$" && (i === 0 || input[i - 1] !== "\\")) {
      let end = i + 1;
      while (end < input.length) {
        if (input[end] === "\\" && end + 1 < input.length) {
          end += 2;
          continue;
        }
        if (input[end] === "$") break;
        end += 1;
      }
      if (end < input.length && input[end] === "$") {
        out += input.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }

    // Preserve bare LaTeX subscripts/superscripts like `V_{dc}` or `10^{3}`
    if ((ch === "_" || ch === "^") && input[i + 1] === "{") {
      const close = readBalancedBraces(input, i + 1);
      if (close > i + 1) {
        out += input.slice(i, close + 1);
        i = close + 1;
        continue;
      }
    }

    // Unescape common BibTeX punctuation escapes `\&`, `\%`
    if (ch === "\\" && (input[i + 1] === "&" || input[i + 1] === "%")) {
      out += input[i + 1];
      i += 2;
      continue;
    }

    // Preserve LaTeX command with braced argument(s), e.g. `\mathrm{GFM}`, `\frac{a}{b}`
    if (ch === "\\") {
      const cmdMatch = /^\\([a-zA-Z]+)/.exec(input.slice(i));
      if (cmdMatch) {
        let cursor = i + cmdMatch[0].length;
        let consumed = false;
        while (cursor < input.length && input[cursor] === "{") {
          const close = readBalancedBraces(input, cursor);
          if (close < 0) break;
          cursor = close + 1;
          consumed = true;
        }
        if (consumed) {
          out += input.slice(i, cursor);
          i = cursor;
          continue;
        }
      }
    }

    if (ch === "{" || ch === "}") {
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.trim();
}

function splitFields(input: string) {
  const fields: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (escaped) { escaped = false; continue; }
    if (char === "\\") { escaped = true; continue; }
    if (char === '"' && depth === 0) quote = !quote;
    if (!quote) {
      if (char === "{") depth += 1;
      if (char === "}") depth -= 1;
      if (char === "," && depth === 0) {
        fields.push(input.slice(start, i));
        start = i + 1;
      }
    }
  }
  fields.push(input.slice(start));
  return fields;
}

export function parseBibtex(source: string): BibEntry[] {
  const entries: BibEntry[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const at = source.indexOf("@", cursor);
    if (at < 0) break;
    const header = source.slice(at).match(/^@([a-zA-Z]+)\s*([({])/);
    if (!header) { cursor = at + 1; continue; }
    const entryType = header[1].toLowerCase();
    const open = header[2];
    const close = open === "{" ? "}" : ")";
    const bodyStart = at + header[0].length;
    let depth = 1;
    let quote = false;
    let escaped = false;
    let end = bodyStart;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (escaped) { escaped = false; continue; }
      if (char === "\\") { escaped = true; continue; }
      if (char === '"' && depth === 1) quote = !quote;
      if (!quote) {
        if (char === open) depth += 1;
        if (char === close) depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) break;
    cursor = end + 1;
    if (["comment", "preamble", "string"].includes(entryType)) continue;
    const raw = source.slice(at, end + 1);
    const body = source.slice(bodyStart, end);
    const comma = body.indexOf(",");
    if (comma > 0) {
      const key = body.slice(0, comma).trim();
      const values: Record<string, string> = {};
      for (const field of splitFields(body.slice(comma + 1))) {
        const equals = field.indexOf("=");
        if (equals > 0) {
          const keyName = field.slice(0, equals).trim().toLowerCase();
          const unwrapped = unwrap(field.slice(equals + 1));
          values[keyName] = keyName === "doi" || keyName === "url"
            ? unwrapped.replace(/[{}]/g, "").trim()
            : cleanBibtexField(unwrapped);
        }
      }
      const title = values.title?.trim();
      if (title) {
        entries.push({
          key,
          type: entryType,
          venueType: mapVenueType(entryType),
          title,
          authors: values.author?.replace(/\s+and\s+/gi, "; ") ?? "",
          venue: values.journal ?? values.booktitle ?? values.publisher ?? "",
          year: values.year && /^\d{4}$/.test(values.year) ? Number(values.year) : null,
          doi: normalizeDoi(values.doi),
          url: values.url?.trim() ?? "",
          abstract: values.abstract ?? "",
          keywords: values.keywords ?? "",
          raw,
        });
      }
    }
  }
  return entries;
}

export function bibtexIdentity(entry: Pick<BibEntry, "doi" | "title" | "year">) {
  return entry.doi ? `doi:${normalizeDoi(entry.doi)}` : `title:${normalizeTitle(entry.title)}:${entry.year ?? ""}`;
}

export type LiteratureIndex = {
  byDoi: Map<string, { id: string; archivedAt: string | null }>;
  byTitleYear: Map<string, { id: string; archivedAt: string | null }>;
};

export function buildLiteratureDuplicateIndex(): LiteratureIndex {
  const rows = sqlite.prepare("SELECT id, title, year, doi, archived_at FROM literature_items").all() as {
    id: string;
    title: string;
    year: number | null;
    doi: string | null;
    archived_at: string | null;
  }[];
  const byDoi = new Map<string, { id: string; archivedAt: string | null }>();
  const byTitleYear = new Map<string, { id: string; archivedAt: string | null }>();
  for (const row of rows) {
    const info = { id: row.id, archivedAt: row.archived_at };
    const doi = normalizeDoi(row.doi);
    if (doi && !byDoi.has(doi)) byDoi.set(doi, info);
    const titleKey = `${normalizeTitle(row.title)}:${row.year ?? ""}`;
    if (!byTitleYear.has(titleKey)) byTitleYear.set(titleKey, info);
  }
  return { byDoi, byTitleYear };
}

export function matchLiteratureDuplicate(
  index: LiteratureIndex,
  entry: Pick<BibEntry, "doi" | "title" | "year">,
): { duplicateId: string | null; duplicateArchived: boolean } {
  const doi = normalizeDoi(entry.doi);
  const matchedByDoi = doi ? index.byDoi.get(doi) : undefined;
  const titleKey = `${normalizeTitle(entry.title)}:${entry.year ?? ""}`;
  const matched = matchedByDoi ?? index.byTitleYear.get(titleKey);
  if (!matched) return { duplicateId: null, duplicateArchived: false };
  return { duplicateId: matched.id, duplicateArchived: Boolean(matched.archivedAt) };
}

export function findLiteratureDuplicates(entries: BibEntry[]) {
  const index = buildLiteratureDuplicateIndex();
  return entries.map((entry) => ({
    ...entry,
    identity: bibtexIdentity(entry),
    ...matchLiteratureDuplicate(index, entry),
  }));
}
