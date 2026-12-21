import Link from "next/link";
import { Fragment } from "react";
import { helperInAppHref } from "@/lib/helper/nav";

type Inline =
  | { type: "text"; value: string }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; external: boolean; children: Inline[] };

type Block = { type: "p"; text: string } | { type: "ul"; items: string[] };

function safeHref(raw: string, projectId: string | null): { href: string; external: boolean } | null {
  return helperInAppHref(raw, projectId);
}

function italicEnd(input: string, start: number, marker: string): number {
  if (input[start + 1] === undefined || /\s/.test(input[start + 1]) || input[start + 1] === marker) return -1;
  if (marker === "_" && start > 0 && /[\p{L}\p{N}_]/u.test(input[start - 1])) return -1;
  for (let index = start + 2; index < input.length; index += 1) {
    if (input[index] === "\n") return -1;
    if (input[index] !== marker || /\s/.test(input[index - 1])) continue;
    if (marker === "_" && index + 1 < input.length && /[\p{L}\p{N}_]/u.test(input[index + 1])) continue;
    return index;
  }
  return -1;
}

function parseInlines(input: string, projectId: string | null): Inline[] {
  const nodes: Inline[] = [];
  let index = 0;

  function pushText(value: string) {
    if (!value) return;
    const last = nodes[nodes.length - 1];
    if (last?.type === "text") last.value += value;
    else nodes.push({ type: "text", value });
  }

  while (index < input.length) {
    if (input[index] === "`") {
      const end = input.indexOf("`", index + 1);
      if (end > index + 1) {
        nodes.push({ type: "code", value: input.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }

    if (input[index] === "[") {
      const labelEnd = input.indexOf("]", index + 1);
      if (labelEnd > index + 1 && input[labelEnd + 1] === "(") {
        const hrefEnd = input.indexOf(")", labelEnd + 2);
        const label = input.slice(index + 1, labelEnd);
        if (hrefEnd > labelEnd + 1 && !label.includes("[") && !label.includes("]")) {
          const href = safeHref(input.slice(labelEnd + 2, hrefEnd), projectId);
          if (href) {
            nodes.push({ type: "link", ...href, children: parseInlines(label, projectId) });
            index = hrefEnd + 1;
            continue;
          }
        }
      }
    }

    if (input.startsWith("**", index) || input.startsWith("__", index)) {
      const marker = input.slice(index, index + 2);
      const end = input.indexOf(marker, index + 2);
      if (end > index + 2) {
        nodes.push({ type: "bold", children: parseInlines(input.slice(index + 2, end), projectId) });
        index = end + 2;
        continue;
      }
    }

    if (input[index] === "*" || input[index] === "_") {
      const end = italicEnd(input, index, input[index]);
      if (end > index + 1) {
        nodes.push({ type: "italic", children: parseInlines(input.slice(index + 1, end), projectId) });
        index = end + 1;
        continue;
      }
    }

    pushText(input[index]);
    index += 1;
  }

  return nodes;
}

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: string[] | null = null;

  function flushParagraph() {
    if (paragraph.length === 0) return;
    blocks.push({ type: "p", text: paragraph.join("\n") });
    paragraph = [];
  }

  function flushList() {
    if (!list || list.length === 0) return;
    blocks.push({ type: "ul", items: list });
    list = null;
  }

  for (const line of lines) {
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }

    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      flushParagraph();
      const pieces = bullet[1].split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);
      list ??= [];
      list.push(...pieces);
      continue;
    }

    const inline = /^(.*[.!:])\s+-\s+(\S.*)$/.exec(line);
    if (inline) {
      const items = inline[2].split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);
      if (items.length > 0) {
        flushParagraph();
        flushList();
        blocks.push({ type: "p", text: inline[1] });
        blocks.push({ type: "ul", items });
        continue;
      }
    }

    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return blocks;
}

function InlineView({ nodes }: { nodes: Inline[] }) {
  return nodes.map((node, index) => {
    if (node.type === "text") return <Fragment key={index}>{node.value}</Fragment>;
    if (node.type === "bold") return <strong key={index}><InlineView nodes={node.children} /></strong>;
    if (node.type === "italic") return <em key={index}><InlineView nodes={node.children} /></em>;
    if (node.type === "code") {
      return (
        <code key={index} className="rounded bg-muted px-1 font-mono text-[0.85em]">
          {node.value}
        </code>
      );
    }
    if (node.external) {
      return (
        <a key={index} href={node.href} className="link" target="_blank" rel="noopener noreferrer">
          <InlineView nodes={node.children} />
        </a>
      );
    }
    return (
      <Link key={index} href={node.href} className="link">
        <InlineView nodes={node.children} />
      </Link>
    );
  });
}

export function HelperMarkdown({ text, projectId = null }: { text: string; projectId?: string | null }) {
  const blocks = parseBlocks(text);
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-2">
      {blocks.map((block, index) =>
        block.type === "ul" ? (
          <ul key={index} className="list-disc space-y-1 pl-4">
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>
                <InlineView nodes={parseInlines(item, projectId)} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={index}>
            {block.text.split("\n").map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                <InlineView nodes={parseInlines(line, projectId)} />
              </Fragment>
            ))}
          </p>
        ),
      )}
    </div>
  );
}

export function HelperMessage({ role, text, projectId = null }: { role: "user" | "helper"; text: string; projectId?: string | null }) {
  if (role === "user") return text;
  return <HelperMarkdown text={text} projectId={projectId} />;
}
