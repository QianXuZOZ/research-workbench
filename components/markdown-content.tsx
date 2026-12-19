"use client";

import { Fragment, useEffect, useMemo, useRef } from "react";
import katex from "katex";
import { parseMarkdown, type BlockNode, type InlineNode, type ListBlockData } from "@/lib/markdown";

function MathFormula({ tex, displayMode }: { tex: string; displayMode: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      katex.render(tex, el, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: "ignore",
      });
    } catch {
      el.textContent = tex;
    }
  }, [tex, displayMode]);

  return (
    <span
      ref={ref}
      className={displayMode ? "md-math-block" : "md-math-inline"}
      aria-label={tex}
    >
      <code>{tex}</code>
    </span>
  );
}

function renderInlines(nodes: InlineNode[], keyPrefix: string) {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return <Fragment key={key}>{node.value}</Fragment>;
      case "break":
        return <br key={key} />;
      case "code":
        return <code key={key} className="md-inline-code">{node.value}</code>;
      case "mathInline":
        return <MathFormula key={key} tex={node.value} displayMode={false} />;
      case "strong":
        return <strong key={key}>{renderInlines(node.children, key)}</strong>;
      case "em":
        return <em key={key}>{renderInlines(node.children, key)}</em>;
      case "del":
        return <del key={key}>{renderInlines(node.children, key)}</del>;
      case "link":
        return (
          <a
            key={key}
            href={node.href}
            target={node.href.startsWith("http") ? "_blank" : undefined}
            rel={node.href.startsWith("http") ? "noopener noreferrer" : undefined}
          >
            {renderInlines(node.children, key)}
          </a>
        );
      case "image":
        return (
          <img
            key={key}
            className="md-inline-image"
            src={node.src}
            alt={node.alt}
            loading="lazy"
          />
        );
    }
  });
}

function renderList(list: ListBlockData, keyPrefix: string) {
  const ListTag = list.ordered ? "ol" : "ul";
  return (
    <ListTag key={keyPrefix} className={list.items.some((item) => item.checked !== undefined) ? "md-task-list" : undefined}>
      {list.items.map((item, idx) => (
        <li key={`${keyPrefix}-li-${idx}`} className={item.checked !== undefined ? "md-task-item" : undefined}>
          {item.checked !== undefined && (
            <input type="checkbox" checked={item.checked} readOnly aria-label={item.checked ? "已完成" : "未完成"} />
          )}
          <span>{renderInlines(item.children, `${keyPrefix}-li-${idx}`)}</span>
          {item.sublist && renderList(item.sublist, `${keyPrefix}-li-${idx}-sub`)}
        </li>
      ))}
    </ListTag>
  );
}

function renderBlock(block: BlockNode, keyPrefix: string) {
  switch (block.type) {
    case "heading": {
      const children = renderInlines(block.children, keyPrefix);
      if (block.level === 1) return <h1 key={keyPrefix}>{children}</h1>;
      if (block.level === 2) return <h2 key={keyPrefix}>{children}</h2>;
      if (block.level === 3) return <h3 key={keyPrefix}>{children}</h3>;
      if (block.level === 4) return <h4 key={keyPrefix}>{children}</h4>;
      if (block.level === 5) return <h5 key={keyPrefix}>{children}</h5>;
      return <h6 key={keyPrefix}>{children}</h6>;
    }
    case "code":
      return (
        <pre key={keyPrefix} className="md-code-block" data-lang={block.lang || undefined}>
          <code>{block.value}</code>
        </pre>
      );
    case "mathBlock":
      return <MathFormula key={keyPrefix} tex={block.value} displayMode />;
    case "hr":
      return <hr key={keyPrefix} />;
    case "blockquote":
      return (
        <blockquote key={keyPrefix}>
          {block.children.map((child, idx) => renderBlock(child, `${keyPrefix}-bq-${idx}`))}
        </blockquote>
      );
    case "table":
      return (
        <div key={keyPrefix} className="md-table-wrap">
          <table>
            <thead>
              <tr>
                {block.headers.map((cell, idx) => (
                  <th key={`${keyPrefix}-h-${idx}`}>{renderInlines(cell, `${keyPrefix}-h-${idx}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={`${keyPrefix}-r-${rIdx}`}>
                  {row.map((cell, cIdx) => (
                    <td key={`${keyPrefix}-r-${rIdx}-c-${cIdx}`}>{renderInlines(cell, `${keyPrefix}-r-${rIdx}-c-${cIdx}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "list":
      return renderList(block, keyPrefix);
    case "paragraph":
      return <p key={keyPrefix}>{renderInlines(block.children, keyPrefix)}</p>;
  }
}

export function MarkdownContent({ text, className = "" }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  if (!text.trim()) return null;
  return (
    <div className={`md-content ${className}`.trim()}>
      {blocks.map((block, index) => renderBlock(block, `b-${index}`))}
    </div>
  );
}
