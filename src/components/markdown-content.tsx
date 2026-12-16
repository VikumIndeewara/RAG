"use client";

import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { MouseEvent } from "react";
import type { Nodes, Parents, Root } from "mdast";

const BR_TAG = /^<br\s*\/?>$/i;

/**
 * Turns a model's `<br>` tags (common inside table cells, where Markdown has
 * no line breaks) into real line breaks. All other raw HTML is still shown as
 * text, so answers and source passages can't inject markup.
 */
function remarkBreakTags() {
  const visit = (node: Nodes) => {
    if (!("children" in node)) return;
    const parent = node as Parents;
    parent.children = parent.children.flatMap((child): typeof parent.children => {
      if (child.type === "html" && BR_TAG.test(child.value.trim())) {
        // Inline (inside a paragraph or table cell): a line break. On a line of its own: dropped.
        const inline = parent.type !== "root" && parent.type !== "blockquote" && parent.type !== "listItem";
        return inline ? [{ type: "break" }] as typeof parent.children : [];
      }
      visit(child);
      return [child];
    });
  };
  return (tree: Root) => visit(tree);
}

const markdownPlugins = [remarkGfm, remarkMath, remarkBreakTags];
const markdownRenderPlugins = [rehypeKatex];
const markdownCodePattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`+[^`\n]*?`+)/g;

function normalizeMathDelimiters(text: string) {
  return text.split(markdownCodePattern).map((part, index) => {
    if (index % 2 === 1) return part;
    return part
      .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expression: string) => `$$${expression}$$`)
      .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expression: string) => `$${expression}$`);
  }).join("");
}

function linkCitations(text: string, validCitationIds: Set<string>) {
  return text.split(markdownCodePattern).map((part, index) => {
    if (index % 2 === 1) return part;
    return part.replace(/\[(S\d+)\]/g, (marker, citationId: string) =>
      validCitationIds.has(citationId) ? `[${marker}](#source-${citationId})` : marker,
    );
  }).join("");
}

export function MarkdownContent({
  text,
  className,
  citationIds = [],
  onCitationClick,
}: {
  text: string;
  className: string;
  citationIds?: string[];
  onCitationClick?: (citationId: string) => void;
}) {
  const markdown = linkCitations(normalizeMathDelimiters(text), new Set(citationIds));

  function handleCitationClick(event: MouseEvent<HTMLDivElement>) {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#source-"]');
    if (!link) return;
    const citationId = link.hash.slice("#source-".length);
    if (!citationIds.includes(citationId)) return;
    event.preventDefault();
    onCitationClick?.(citationId);
  }

  return <div className={`markdown-content ${className}`} onClick={handleCitationClick}>
    <ReactMarkdown remarkPlugins={markdownPlugins} rehypePlugins={markdownRenderPlugins}>
      {markdown}
    </ReactMarkdown>
  </div>;
}
