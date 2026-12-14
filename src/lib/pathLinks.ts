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

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
