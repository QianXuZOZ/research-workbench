export type InlineNode =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "mathInline"; value: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "del"; children: InlineNode[] }
  | { type: "link"; href: string; children: InlineNode[] }
  | { type: "image"; src: string; alt: string }
  | { type: "break" };

export type ListBlockData = {
  ordered: boolean;
  items: ListItemNode[];
};

export type ListItemNode = {
  checked?: boolean;
  children: InlineNode[];
  sublist?: ListBlockData;
};

export type BlockNode =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: "code"; lang: string; value: string }
  | { type: "mathBlock"; value: string }
  | { type: "table"; headers: InlineNode[][]; rows: InlineNode[][][] }
  | { type: "list"; ordered: boolean; items: ListItemNode[] }
  | { type: "blockquote"; children: BlockNode[] }
  | { type: "hr" }
  | { type: "paragraph"; children: InlineNode[] };

export function isSafeMarkdownUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (value.startsWith("#")) return true;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function findInlineMathEnd(input: string, startIndex: number): number {
  const afterStart = input[startIndex + 1];
  if (!afterStart || /\s/.test(afterStart) || afterStart === "$") return -1;

  for (let i = startIndex + 1; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "\n") return -1;
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "$") {
      const prev = input[i - 1];
      if (/\s/.test(prev)) return -1;
      // Avoid accidental matching when followed immediately by alphanumeric (e.g. $5$foo)
      const next = input[i + 1];
      if (next && next === "$") return -1;
      const inner = input.slice(startIndex + 1, i);
      // Heuristic: reject currency ranges like $100-$200 or $100,$200 if pure digits
      if (/^\d+(?:[.,]\d+)?$/.test(inner) && next && /[a-zA-Z0-9\u4e00-\u9fa5]/.test(next)) {
        return -1;
      }
      return i;
    }
  }
  return -1;
}

export function parseInline(input: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let i = 0;
  let buffer = "";

  const flushText = () => {
    if (buffer) {
      nodes.push({ type: "text", value: buffer });
      buffer = "";
    }
  };

  while (i < input.length) {
    const ch = input[i];

    if (ch === "\n") {
      flushText();
      nodes.push({ type: "break" });
      i += 1;
      continue;
    }

    // Backslash escape for ASCII punctuation
    if (ch === "\\" && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~$|<>]/.test(input[i + 1])) {
      buffer += input[i + 1];
      i += 2;
      continue;
    }

    // Inline code
    if (ch === "`") {
      const end = input.indexOf("`", i + 1);
      if (end > i + 1 && !input.slice(i + 1, end).includes("\n")) {
        flushText();
        nodes.push({ type: "code", value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Inline math $...$
    if (ch === "$" && input[i + 1] !== "$") {
      const end = findInlineMathEnd(input, i);
      if (end > i + 1) {
        flushText();
        nodes.push({ type: "mathInline", value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Images ![alt](src)
    if (ch === "!" && input[i + 1] === "[") {
      const closeBracket = input.indexOf("]", i + 2);
      if (closeBracket > i + 1 && input[closeBracket + 1] === "(") {
        let depth = 1;
        let p = closeBracket + 2;
        while (p < input.length && depth > 0) {
          if (input[p] === "(") depth += 1;
          else if (input[p] === ")") depth -= 1;
          if (depth === 0) break;
          p += 1;
        }
        if (depth === 0) {
          const alt = input.slice(i + 2, closeBracket);
          const src = input.slice(closeBracket + 2, p).trim();
          flushText();
          if (isSafeMarkdownUrl(src)) {
            nodes.push({ type: "image", src, alt });
          } else {
            nodes.push(...parseInline(alt));
          }
          i = p + 1;
          continue;
        }
      }
    }

    // Links [label](url)
    if (ch === "[") {
      const closeBracket = input.indexOf("]", i + 1);
      if (closeBracket > i + 1 && input[closeBracket + 1] === "(") {
        let depth = 1;
        let p = closeBracket + 2;
        while (p < input.length && depth > 0) {
          if (input[p] === "(") depth += 1;
          else if (input[p] === ")") depth -= 1;
          if (depth === 0) break;
          p += 1;
        }
        if (depth === 0) {
          const label = input.slice(i + 1, closeBracket);
          const href = input.slice(closeBracket + 2, p).trim();
          flushText();
          if (isSafeMarkdownUrl(href)) {
            nodes.push({ type: "link", href, children: parseInline(label) });
          } else {
            nodes.push(...parseInline(label));
          }
          i = p + 1;
          continue;
        }
      }
    }

    // Strong **...** or __...__
    if ((ch === "*" && input[i + 1] === "*") || (ch === "_" && input[i + 1] === "_")) {
      const delim = input.slice(i, i + 2);
      const end = input.indexOf(delim, i + 2);
      if (end > i + 2 && !input.slice(i + 2, end).includes("\n")) {
        flushText();
        nodes.push({ type: "strong", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (ch === "~" && input[i + 1] === "~") {
      const end = input.indexOf("~~", i + 2);
      if (end > i + 2 && !input.slice(i + 2, end).includes("\n")) {
        flushText();
        nodes.push({ type: "del", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // Emphasis *...* or word-bounded _..._
    if (ch === "*" || ch === "_") {
      const prevChar = i > 0 ? input[i - 1] : "";
      const nextChar = input[i + 1] ?? "";
      const allowSnakeCaseBypass = ch === "_" && /[a-zA-Z0-9]/.test(prevChar);
      if (!allowSnakeCaseBypass && nextChar && !/\s/.test(nextChar)) {
        let end = i + 1;
        let found = -1;
        while (end < input.length) {
          if (input[end] === "\n") break;
          if (input[end] === "\\" && end + 1 < input.length) {
            end += 2;
            continue;
          }
          if (input[end] === ch && !/\s/.test(input[end - 1])) {
            const afterEnd = input[end + 1] ?? "";
            if (!(ch === "_" && /[a-zA-Z0-9]/.test(afterEnd))) {
              found = end;
              break;
            }
          }
          end += 1;
        }
        if (found > i + 1) {
          flushText();
          nodes.push({ type: "em", children: parseInline(input.slice(i + 1, found)) });
          i = found + 1;
          continue;
        }
      }
    }

    buffer += ch;
    i += 1;
  }

  flushText();
  return nodes;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = "";
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    // Preserve inline code spans verbatim (pipes inside `...` do not split cells)
    if (ch === "`") {
      const end = trimmed.indexOf("`", i + 1);
      if (end > i) {
        current += trimmed.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    // Preserve inline LaTeX math spans verbatim (| and \| inside $...$ stay intact for KaTeX)
    if (ch === "$" && trimmed[i + 1] !== "$") {
      const end = findInlineMathEnd(trimmed, i);
      if (end > i + 1) {
        current += trimmed.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    // Escaped pipe outside code/math becomes literal |
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 2;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  cells.push(current.trim());
  return cells;
}

function lineIndent(line: string): number {
  const match = line.match(/^(\s*)/);
  if (!match) return 0;
  return match[1].replace(/\t/g, "  ").length;
}

function parseListBlock(lines: string[], startIndex: number): { block: { type: "list"; ordered: boolean; items: ListItemNode[] }; nextIndex: number } {
  const first = lines[startIndex];
  const baseIndent = lineIndent(first);
  const ordered = /^\s*\d+[.)]\s+/.test(first);
  const items: ListItemNode[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const current = lines[i];
    if (!current.trim()) break;
    const indent = lineIndent(current);
    if (indent < baseIndent) break;

    if (indent >= baseIndent + 2 && (/^\s*[-*+]\s+/.test(current) || /^\s*\d+[.)]\s+/.test(current)) && items.length > 0) {
      const nested = parseListBlock(lines, i);
      items[items.length - 1].sublist = { ordered: nested.block.ordered, items: nested.block.items };
      i = nested.nextIndex;
      continue;
    }

    if (indent !== baseIndent) break;
    const m = ordered
      ? current.match(/^\s*\d+[.)]\s+(.*)$/)
      : current.match(/^\s*[-*+]\s+(.*)$/);
    if (!m) break;
    const rawItem = m[1];
    const taskMatch = !ordered ? rawItem.match(/^\[([ xX])\]\s+(.*)$/) : null;
    if (taskMatch) {
      items.push({
        checked: taskMatch[1].toLowerCase() === "x",
        children: parseInline(taskMatch[2]),
      });
    } else {
      items.push({ children: parseInline(rawItem) });
    }
    i += 1;
  }

  return { block: { type: "list", ordered, items }, nextIndex: i };
}

export function parseMarkdown(input: string): BlockNode[] {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = trimmed.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fence) {
      const lang = fence[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, value: codeLines.join("\n") });
      continue;
    }

    // Display math block $$...$$ (single line or multiline)
    if (trimmed.startsWith("$$")) {
      const rest = trimmed.slice(2);
      if (rest.endsWith("$$") && rest.length > 2) {
        blocks.push({ type: "mathBlock", value: rest.slice(0, -2).trim() });
        i += 1;
        continue;
      }
      const mathLines: string[] = [];
      if (rest.trim()) mathLines.push(rest.trim());
      i += 1;
      let closed = false;
      while (i < lines.length) {
        const current = lines[i];
        const endIdx = current.indexOf("$$");
        if (endIdx >= 0) {
          const before = current.slice(0, endIdx).trim();
          if (before) mathLines.push(before);
          closed = true;
          i += 1;
          break;
        }
        mathLines.push(current);
        i += 1;
      }
      if (closed || mathLines.length > 0) {
        blocks.push({ type: "mathBlock", value: mathLines.join("\n").trim() });
        continue;
      }
    }

    // Heading
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: "heading", level, children: parseInline(heading[2]) });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s{0,3}(\*{3,}|-{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", children: parseMarkdown(quoteLines.join("\n")) });
      continue;
    }

    // Markdown table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line).map((cell) => parseInline(cell));
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitTableRow(lines[i]).map((cell) => parseInline(cell));
        rows.push(cells);
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Ordered or unordered list (with optional GFM task checkboxes and nested lists)
    const unorderedMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    const orderedMatch = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (unorderedMatch || orderedMatch) {
      const parsed = parseListBlock(lines, i);
      blocks.push(parsed.block);
      i = parsed.nextIndex;
      continue;
    }

    // Paragraph (stop before any block boundary)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      const nextTrimmed = next.trim();
      if (
        !nextTrimmed
        || nextTrimmed.startsWith("```")
        || nextTrimmed.startsWith("$$")
        || nextTrimmed.startsWith(">")
        || /^\s{0,3}#{1,6}\s+/.test(next)
        || /^\s{0,3}(\*{3,}|-{3,}|_{3,})\s*$/.test(next)
        || /^\s*([-*+]|\d+[.)])\s+/.test(next)
        || (next.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ type: "paragraph", children: parseInline(paraLines.join("\n")) });
  }

  return blocks;
}
