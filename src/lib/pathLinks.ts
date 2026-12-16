/**
 * File paths written in an agent's prose, so the desktop thread can make them
 * clickable. The token is found here and the file to open is separated from the
 * `:line:column` suffix; the renderer decides what is text and what is code.
 */
export interface PathMatch {
  /** Index of the token in the prose. */
  start: number;
  /** End of the token, before any sentence punctuation that follows it. */
  end: number;
  /** What the reader sees: the token, line suffix included. */
  text: string;
  /** What to open: the token without its line suffix. */
  path: string;
}

/**
 * A token starting at a boundary: absolute, home or dot-relative, or a relative
 * path with a slash. The lookbehind keeps `https://` from matching at its
 * slashes, and the excluded set stops the token at a backtick (a code span the
 * parser owns) or at CJK punctuation, which rarely follows a space.
 */
const CANDIDATE =
  /(?:^|(?<=[\s([{"'“，。；：！？、（）【】「」『』《》]))((?:~\/|\/|\.{1,2}\/)[^\s<>"'`，。；：！？、（）【】「」『』《》‘’“”]*|[\w.@+-]+(?:\/[\w.@+-]+)+)(:\d+(?::\d+)?)?/g;

/** Sentence punctuation and closing brackets a prose token can end with. */
const TRAILING = /[.,;:!?)\]}'"”]+$/;

/** A line and optional column Claude appends to a path when it cites one. */
const LINE_SUFFIX = /^(.*?)(:\d+(?::\d+)?)$/;

export function findPaths(text: string): PathMatch[] {
  const found: PathMatch[] = [];
  for (const match of text.matchAll(CANDIDATE)) {
    const start = match.index!;
    // A backtick right after it means the renderer has a code span, not prose.
    if (text[start + match[0].length] === '`') continue;
    const trimmed = match[0].replace(TRAILING, "");
    if (trimmed.length < 3) continue;
    const line = LINE_SUFFIX.exec(trimmed);
    const path = line ? line[1]! : trimmed;
    // `https://` and `//host` are links, not files.
    if (path.startsWith("//") || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) continue;
    // A bare `foo/bar` is prose until its last segment names a file; `and/or`
    // and `24/7` are not paths.
    if (!/^(?:~\/|\/|\.{1,2}\/)/.test(path) && !/\.[A-Za-z0-9]{1,8}$/.test(lastSegment(path))) {
      continue;
    }
    found.push({ start, end: start + trimmed.length, text: trimmed, path });
  }
  return found;
}

/** The token as a path, when it is one whole thing: a `src/app.ts:12` in code. */
export function wholePath(value: string): PathMatch | null {
  const found = findPaths(value);
  const only = found.length === 1 ? found[0]! : null;
  return only && only.start === 0 && only.end === value.length ? only : null;
}

/** A name for the phone's cached copy of `path`: stable, and safe as a file name. */
export function remoteCacheName(path: string): string {
  // FNV-1a over the path, then the original name so a person can tell them apart.
  let hash = 0x811c9dc5;
  for (let index = 0; index < path.length; index += 1) {
    hash ^= path.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const name = lastSegment(path).replace(/[^A-Za-z0-9._-]/g, '-').slice(-40);
  return `${hash.toString(16).padStart(8, '0')}-${name}`;
}

/** The byte size a base64 string stands for, without decoding it. */
export function base64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * A file a transcript points at: what to show, and what to fetch from the host.
 * The same shape as a `PathMatch`, found the wider way — `file://` URLs and
 * markdown link targets included, since those are how an agent cites a file it
 * just wrote.
 */
export interface FileLink {
  start: number;
  end: number;
  /** What the reader sees, usually the path itself. */
  text: string;
  /** The host path, decoded and without a line suffix. */
  path: string;
}

/** A `file://` URL in prose or a link target, up to the next space or bracket. */
const FILE_URL = /file:\/\/(?:localhost)?(\/[^\s<>"'`[\]]*)/g;

/** The host path a link target names, or null when it is not one of ours. */
export function filePathFromHref(href: string): string | null {
  const trimmed = href.trim();
  const fileUrl = /^file:\/\/(?:localhost)?(\/[^\s]*)$/.exec(trimmed);
  if (fileUrl !== null) {
    const encoded = fileUrl[1] ?? '';
    try {
      return decodeURI(encoded);
    } catch {
      return encoded;
    }
  }
  return /^(?:\/|~\/|\.{1,2}\/)/.test(trimmed) ? trimmed : null;
}

/**
 * Every file the text points at, in order: bare paths as `findPaths` finds
 * them, plus `file://` URLs. A token found both ways is reported once.
 */
export function findFileLinks(text: string): FileLink[] {
  const found: FileLink[] = [];
  for (const match of text.matchAll(FILE_URL)) {
    const start = match.index ?? 0;
    const raw = match[0];
    const path = filePathFromHref(raw);
    if (path !== null) found.push({ start, end: start + raw.length, text: raw, path });
  }
  for (const match of findPaths(text)) {
    // A `~` or `.` prefix is relative to the shell the file is described in;
    // those are not fetchable without knowing the host's home.
    if (!match.path.startsWith('/')) continue;
    if (found.some((link) => match.start >= link.start && match.start < link.end)) continue;
    found.push({ start: match.start, end: match.end, text: match.text, path: match.path });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** What a fetched file is, from its name alone. */
export type RemoteFileKind = 'image' | 'markdown' | 'text' | 'binary';

const IMAGE = /\.(?:png|jpe?g|gif|webp|heic|heif|bmp|tiff?)$/i;
const MARKDOWN = /\.(?:md|markdown|mdx)$/i;
/** Extensions worth showing as text; anything else is offered for download. */
const TEXT = new Set([
  'txt', 'log', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'env', 'properties',
  'csv', 'tsv', 'xml', 'html', 'htm', 'css', 'scss', 'less', 'svg',
  'sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'pl', 'lua', 'sql',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'swift', 'kt', 'kts', 'java', 'go', 'rs', 'c', 'h', 'cc',
  'cpp', 'hpp', 'm', 'mm', 'cs', 'php', 'ex', 'exs', 'erl', 'hs', 'clj', 'scala', 'dart',
  'patch', 'diff', 'lock', 'gitignore', 'dockerignore', 'editorconfig',
]);
const TEXT_NAMES = new Set(['Makefile', 'Dockerfile', 'README', 'LICENSE', 'Procfile', 'Gemfile', 'CMakeLists.txt']);

export function remoteFileKind(path: string): RemoteFileKind {
  if (IMAGE.test(path)) return 'image';
  if (MARKDOWN.test(path)) return 'markdown';
  const name = lastSegment(path);
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (TEXT.has(extension) || TEXT_NAMES.has(name)) return 'text';
  return 'binary';
}

/** The name a tab and a viewer call the file. */
export function remoteFileTitle(path: string): string {
  const name = lastSegment(path);
  return name.length > 0 ? name : path;
}

