import MarkdownIt from 'markdown-it';

/**
 * What an agent writes, as blocks and inline runs.
 *
 * The block grammar is CommonMark plus the GFM extensions markdown-it enables
 * by default (tables, strikethrough, bare-address links, Setext headings, task
 * checks as ordinary list text). It used to be hand-written here, and every
 * construct it did not know — Setext headings, nested lists, `~~strike~~`,
 * pictures, entities — reached the bubble as raw characters. A real parser is
 * the one place where borrowing beats owning.
 *
 * The renderer (`src/components/Markdown.tsx`) still lays the blocks out
 * itself: a styled string cannot put a list, a table or a code block on rows
 * of its own. Inline runs are re-read from each block's own source text by
 * `parseInline`, so what the person copies out of a bubble is exactly the
 * markup the agent wrote.
 */

export type MarkdownBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'bullet'; items: string[] }
  | { kind: 'numbered'; start: number; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; language: string | null; content: string }
  | { kind: 'table'; headers: string[]; align: TableAlign[]; rows: string[][] }
  | { kind: 'rule' };

/** A column's alignment from its `:--`, `:-:` or `--:` separator; null is the default. */
export type TableAlign = 'left' | 'center' | 'right' | null;

export type InlineSpan =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'strike'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string };

/**
 * CommonMark, with the GFM extensions markdown-it has on by default. Raw HTML
 * stays text: this is a chat bubble, and a reply containing `<details>` should
 * read as the characters the agent wrote rather than as markup we execute.
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

/** `md.parse`'s token: markdown-it ships types as `export =`, which cannot be imported by name. */
type Token = ReturnType<typeof md.parse>[number];

export function parseMarkdown(text: string): MarkdownBlock[] {
  const tokens = md.parse(text, {});
  return blocks(tokens, 0, tokens.length);
}

function blocks(tokens: readonly Token[], start: number, end: number): MarkdownBlock[] {
  const out: MarkdownBlock[] = [];
  for (let i = start; i < end; i += 1) {
    const token = tokens[i]!;
    switch (token.type) {
      case 'paragraph_open': {
        const inline = tokens[i + 1];
        if (inline?.type === 'inline') out.push({ kind: 'paragraph', text: inline.content });
        i += 2; // inline, paragraph_close
        break;
      }
      case 'heading_open': {
        const inline = tokens[i + 1];
        if (inline?.type === 'inline') {
          out.push({ kind: 'heading', level: Number(token.tag.slice(1)), text: inline.content });
        }
        i += 2;
        break;
      }
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const close = token.type === 'bullet_list_open' ? 'bullet_list_close' : 'ordered_list_close';
        const stop = matchingClose(tokens, i, token.type, close);
        const items = listItems(tokens, i + 1, stop);
        if (token.type === 'ordered_list_open') {
          out.push({ kind: 'numbered', start: Number(token.attrGet('start') ?? 1), items });
        } else {
          out.push({ kind: 'bullet', items });
        }
        // A fence inside an item or a quote is code, not list text: it is
        // drawn as its own block after the list, never folded into a bullet.
        out.push(...codeWithin(tokens, i + 1, stop));
        i = stop;
        break;
      }
      case 'blockquote_open': {
        const stop = matchingClose(tokens, i, 'blockquote_open', 'blockquote_close');
        // One quote line per paragraph and list row inside it, as the hand
        // parser joined them: the renderer draws a quote as a single run.
        const lines = innerInlines(tokens, i + 1, stop);
        out.push({ kind: 'quote', text: lines.join('\n') });
        out.push(...codeWithin(tokens, i + 1, stop));
        i = stop;
        break;
      }
      case 'fence':
      case 'code_block': {
        const language = token.type === 'fence' ? token.info.trim() : '';
        out.push({
          kind: 'code',
          language: language.length === 0 ? null : language,
          content: token.content.replace(/\n$/, ''),
        });
        break;
      }
      case 'table_open': {
        const stop = matchingClose(tokens, i, 'table_open', 'table_close');
        out.push(table(tokens, i + 1, stop));
        i = stop;
        break;
      }
      case 'hr':
        out.push({ kind: 'rule' });
        break;
      case 'html_block':
        // Unreachable with `html: false`, kept so a future setting cannot drop
        // text silently: unknown markup shows its characters.
        out.push({ kind: 'paragraph', text: token.content.trim() });
        break;
      default:
        break;
    }
  }
  return out;
}

/** The index of the token closing the group opened at `open`. */
function matchingClose(tokens: readonly Token[], open: number, openType: string, closeType: string): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    if (tokens[i]!.type === openType) depth += 1;
    else if (tokens[i]!.type === closeType) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

/**
 * A list's items, each the source text of its own paragraphs, in order. A
 * nested list contributes its items to the same list: the renderer has one
 * level of bullets, and flattening keeps the words (and their order) rather
 * than drawing them as a paragraph of raw dashes.
 */
function listItems(tokens: readonly Token[], start: number, end: number): string[] {
  const items: string[] = [];
  for (let i = start; i < end; i += 1) {
    if (tokens[i]!.type !== 'list_item_open') continue;
    const stop = matchingClose(tokens, i, 'list_item_open', 'list_item_close');
    for (const line of innerInlines(tokens, i + 1, stop)) {
      // A task item's `[ ]`/`[x]` is grammar to a reader, so it is drawn as a
      // box rather than shown as brackets.
      const task = /^\[( |x|X)\]\s+([\s\S]*)$/.exec(line);
      items.push(task === null ? line : `${task[1] === ' ' ? '☐' : '☑'} ${task[2]}`);
    }
    i = stop;
  }
  return items;
}

/** Fenced or indented code inside a list or a quote, as its own blocks. */
function codeWithin(tokens: readonly Token[], start: number, end: number): MarkdownBlock[] {
  const out: MarkdownBlock[] = [];
  for (let i = start; i < end; i += 1) {
    const token = tokens[i]!;
    if (token.type !== 'fence' && token.type !== 'code_block') continue;
    const language = token.type === 'fence' ? token.info.trim() : '';
    out.push({
      kind: 'code',
      language: language.length === 0 ? null : language,
      content: token.content.replace(/\n$/, ''),
    });
  }
  return out;
}

/** The source text of every inline run between `start` and `end`, in order. */
function innerInlines(tokens: readonly Token[], start: number, end: number): string[] {
  const lines: string[] = [];
  for (let i = start; i < end; i += 1) {
    if (tokens[i]!.type === 'inline') lines.push(tokens[i]!.content);
  }
  return lines;
}

/**
 * A table's header row, alignments and body rows. Each cell keeps its inline
 * source, so bold, code and links inside a cell go through `parseInline` as
 * they do in prose; `\|` is the one escape a cell needs undoing, since the
 * pipe is the column separator and never meant to be read.
 */
function table(tokens: readonly Token[], start: number, end: number): Extract<MarkdownBlock, { kind: 'table' }> {
  const headers: string[] = [];
  const align: TableAlign[] = [];
  const rows: string[][] = [];
  let inHead = false;
  for (let i = start; i < end; i += 1) {
    const type = tokens[i]!.type;
    if (type === 'thead_open') inHead = true;
    else if (type === 'thead_close') inHead = false;
    else if (type === 'tr_open' && !inHead) rows.push([]);
    else if (type === 'th_open' || type === 'td_open') {
      const cell = tokens[i + 1]?.type === 'inline' ? cellText(tokens[i + 1]!.content) : '';
      if (type === 'th_open') {
        headers.push(cell);
        align.push(alignment(tokens[i]!.attrGet('style')));
      } else {
        rows[rows.length - 1]?.push(cell);
      }
    }
  }
  return { kind: 'table', headers, align, rows: rows.filter((row) => row.length > 0) };
}

/** A cell's text, with the escapes the table grammar itself owns undone. */
function cellText(content: string): string {
  return content.replace(/\\\|/g, '|').replace(/\n+/g, ' ');
}

function alignment(style: string | number | null | undefined): TableAlign {
  const value = /text-align:\s*(left|center|right)/.exec(String(style ?? ''))?.[1];
  return value === undefined ? null : (value as TableAlign);
}

/**
 * A run of inline Markdown: `**bold**`, `_italic_`, `~~struck~~`, `` `code` ``,
 * links and bare addresses.
 *
 * A small hand parser, because the renderer needs to know which runs are
 * styled and the alternatives are a tree of tokens it would immediately
 * flatten again. The delimiters must disappear even when they do not pair up,
 * so a stray asterisk never leaks into a bubble.
 */
export function parseInline(text: string): InlineSpan[] {
  if (text.length === 0) return [{ kind: 'text', text: '' }];
  // A picture is drawn as a link named by its alt text: the bubble has no
  // picture to put there (the agent's own pictures come through as paths the
  // app uploads), and an address you can tap beats the literal `![alt](…)`.
  // Code spans are skipped, where `![…](…)` is the characters being shown.
  const source = text.split(/(`[^`\n]*`)/).map((part, index) =>
    index % 2 === 1
      ? part
      : part.replace(/!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (_whole, alt: string, href: string) =>
          `[${alt.length > 0 ? alt : href}](${href})`
        )
  ).join('');
  const spans: InlineSpan[] = [];
  // The link target allows one level of balanced parentheses, so a URL such as
  // https://en.wikipedia.org/wiki/Rust_(programming_language) is not cut at its
  // first `)` (#108).
  // A bare address (`https://…`) is a link too, as it is in every chat app:
  // agents paste pull request and issue addresses in prose far more often
  // than they write a markdown link, and a URL you have to copy out by hand
  // on a phone is not a link. `<https://…>` is the same with its brackets
  // dropped. Both take the same balanced-parentheses rule as a link target,
  // and trailing punctuation stays prose (`see https://x.dev.`).
  const pattern = /(\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\))|(`([^`]+)`)|(~~([^~]+)~~)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(_([^_]+)_)|(<(https?:\/\/[^\s<>]+)>)|(https?:\/\/(?:[^()\s<>]|\([^()\s]*\))+)/g;

  let cursor = 0;
  for (;;) {
    const match = pattern.exec(source);
    if (match === null) break;

    // Underscores inside identifiers are literal, not emphasis delimiters.
    if (match[12] !== undefined && (
      /[\p{L}\p{N}_]/u.test(text[match.index - 1] ?? '') ||
      /[\p{L}\p{N}_]/u.test(text[match.index + match[0].length] ?? '')
    )) {
      pattern.lastIndex = match.index + 1;
      continue;
    }

    if (match.index > cursor) {
      spans.push({ kind: 'text', text: source.slice(cursor, match.index) });
    }

    if (match[14] !== undefined || match[16] !== undefined) {
      // A sentence's full stop or comma after an address is not part of it.
      const bare = match[16];
      const href = bare === undefined ? match[15]! : bare.replace(/[.,;:!?'"]+$/, '');
      spans.push(safeLink(href) ? { kind: 'link', text: href, href } : { kind: 'text', text: href });
      cursor = match.index + (bare === undefined ? match[0].length : href.length);
      pattern.lastIndex = cursor;
      continue;
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      spans.push(safeLink(match[3]) ? { kind: 'link', text: match[2], href: match[3] }
        : { kind: 'text', text: `${match[2]} (${match[3]})` });
    } else if (match[5] !== undefined) {
      spans.push({ kind: 'code', text: match[5] });
    } else if (match[7] !== undefined) {
      spans.push(...emphasis(match[7], 'strike'));
    } else if (match[9] !== undefined) {
      spans.push(...emphasis(match[9], 'bold'));
    } else if (match[11] !== undefined) {
      spans.push(...emphasis(match[11], 'italic'));
    } else if (match[13] !== undefined) {
      spans.push(...emphasis(match[13], 'italic'));
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < source.length) {
    spans.push({ kind: 'text', text: source.slice(cursor) });
  }
  return spans;
}

/** Styled text, with code spans inside it read as code (HC-117). */
function emphasis(inner: string, kind: 'bold' | 'italic' | 'strike'): InlineSpan[] {
  return parseInline(inner).map((span) => (span.kind === 'text' ? { kind, text: span.text } : span));
}

/** Only web addresses; anything else is text, which cannot be tapped. */
function safeLink(href: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(href);
}
