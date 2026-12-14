import { findPaths, wholePath } from "../../src/lib/pathLinks";

type Node = {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
};

/**
 * Makes file paths in an agent's reply clickable: a bare path in prose, and a
 * code span that is nothing but a path.
 *
 * A remark plugin rather than a regex over the markdown text, so paths inside
 * fenced code and existing links are skipped by the tree's own structure, and
 * rewriting prose cannot break a link that wraps it.
 */
export default function remarkPaths() {
  return (tree: Node) => {
    walk(tree);
  };
}

const ATOMIC = new Set(["link", "image", "code", "html", "definition"]);

function walk(node: Node) {
  const children = node.children;
  if (!children) return;
  const next: Node[] = [];
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string") {
      next.push(...linkify(child.value));
    } else if (child.type === "inlineCode" && typeof child.value === "string") {
      next.push(linked(child.value) ?? child);
    } else {
      if (!ATOMIC.has(child.type)) walk(child);
      next.push(child);
    }
  }
  node.children = next;
}

function linkify(value: string): Node[] {
  const parts: Node[] = [];
  let at = 0;
  for (const match of findPaths(value)) {
    if (match.start > at) parts.push({ type: "text", value: value.slice(at, match.start) });
    parts.push(link(match.path, match.text));
    at = match.end;
  }
  if (at === 0) return [{ type: "text", value }];
  if (at < value.length) parts.push({ type: "text", value: value.slice(at) });
  return parts;
}

function linked(value: string): Node | null {
  const match = wholePath(value);
  return match && link(match.path, value);
}

function link(url: string, text: string): Node {
  return { type: "link", url, children: [{ type: "text", value: text }] };
}
