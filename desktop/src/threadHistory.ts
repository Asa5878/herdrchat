import { invoke } from "@tauri-apps/api/core";
import { cacheStamp } from "../../src/lib/transcript/cacheVersion";
import type { ChatMessage } from "../../src/lib/transcript/message";
import type { ScrollMode } from "../../src/lib/threadScroll";
import { demoHistory } from "./demo";
import type { Host, Row } from "./host";

/**
 * The desktop's half of the thread cache: one IPC call per phase, and the
 * reading positions of chats the reader switched away from.
 *
 * The cache is keyed by a chat's `chatKey` and stamped by its `sessionSig`, so
 * a recycled herdr slot cannot show the previous chat's history. The shared
 * parser still turns transcript lines into bubbles; Rust only moves bytes and
 * rows. Offsets are UTF-8 bytes on the host.
 */

export interface CachedThread {
  messages: ChatMessage[];
  /** Where the live tail resumes, in bytes. */
  cursor: number | null;
  /** Where the cached window starts, so paging up goes above it. */
  startByte: number | null;
  path: string | null;
  /** The cache generation the rows belong to; a commit from another is stale. */
  epoch: number;
}

export type HistorySync =
  | {
      kind: "unchanged";
      stamp: string;
      startByte: number | null;
      /** The tail checkpoint, a paging anchor for a cache with no start. */
      cursor: number | null;
      path: string;
      epoch: number;
    }
  | {
      kind: "window";
      contents: string;
      startByte: number;
      endByte: number;
      truncated: boolean;
      stamp: string;
      path: string;
      epoch: number;
    }
  | {
      kind: "append";
      contents: string;
      startByte: number;
      endByte: number;
      stamp: string;
      path: string;
      epoch: number;
    };

export interface OlderPage {
  contents: string;
  startByte: number;
  reachedStart: boolean;
}

/** A scroll-up page, in transcript lines. */
export const OLDER_LINES = 200;
/** A cache resumed at its tail re-reads the window it already has; keep going. */
const OLDER_EMPTY_PAGES = 6;

/**
 * The session stamp the cache is filed under. The parser's version rides on
 * it, so rows an older parser made are read again rather than shown as they
 * were parsed then. No session id means no history at all — never a guess.
 */
export function signature(row: Row): string | null {
  return row.sessionSig === null || row.sessionSig.length === 0 ? null : cacheStamp(row.sessionSig);
}

/** The chat's cache key. Terminal rows have none and never reach a thread. */
export function cacheKey(row: Row): string {
  return row.chatKey ?? row.paneId;
}

function reader(row: Row): string {
  return row.reader ?? "";
}

export async function seedHistory(host: Host, row: Row, sig: string): Promise<CachedThread | null> {
  if (host === "Demo") return null;
  return invoke<CachedThread>("history_seed", { cacheKey: cacheKey(row), sessionSig: sig });
}

export async function syncHistory(
  host: Host,
  row: Row,
  sig: string,
  previous: string | null
): Promise<HistorySync> {
  if (host === "Demo") {
    const result = demoHistory(row.paneId);
    return previous === result.stamp
      ? {
          kind: "unchanged",
          stamp: result.stamp,
          startByte: 0,
          cursor: 0,
          path: "demo",
          epoch: 0,
        }
      : {
          kind: "window",
          contents: result.contents,
          startByte: 0,
          endByte: result.contents.length,
          truncated: false,
          stamp: result.stamp,
          path: "demo",
          epoch: 0,
        };
  }
  return invoke<HistorySync>("history_sync", {
    target: row.target,
    reader: reader(row),
    cacheKey: cacheKey(row),
    sessionSig: sig,
    previous,
  });
}

export async function commitHistory(
  host: Host,
  row: Row,
  sig: string,
  epoch: number,
  mode: "replace" | "append",
  path: string,
  startByte: number,
  cursor: number,
  messages: readonly ChatMessage[]
): Promise<boolean> {
  // A demo chat is invented in the browser; it must never reach SQLite.
  if (host === "Demo") return true;
  return invoke<boolean>("history_commit", {
    target: row.target,
    reader: reader(row),
    cacheKey: cacheKey(row),
    sessionSig: sig,
    path,
    mode,
    messages,
    startByte,
    cursor,
    epoch,
  });
}

export async function olderHistory(
  host: Host,
  row: Row,
  before: number,
  lines = OLDER_LINES
): Promise<OlderPage> {
  if (host === "Demo") return { contents: "", startByte: 0, reachedStart: true };
  return invoke<OlderPage>("history_older", {
    target: row.target,
    reader: reader(row),
    before,
    lines,
  });
}

/**
 * Where a chat was left. main.tsx remounts a thread when another is opened,
 * so this lives outside React and a switch back lands where the reader was.
 */
export interface Place {
  top: number;
  mode: ScrollMode;
}

/** A chat is remembered per host: two hosts can reuse the same pane ids. */
export function threadKey(host: Host, key: string): string {
  return `${host}\n${key}`;
}

/**
 * How many chats keep a scroll position and window. A long session can visit
 * dozens; past this the least recently left is dropped rather than kept for
 * the life of the process.
 */
const REMEMBERED_CHATS = 64;

function cap<V>(map: Map<string, V>): void {
  while (map.size > REMEMBERED_CHATS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

const places = new Map<string, Place>();

export function rememberPlace(key: string, place: Place): void {
  // Re-setting refreshes its place in insertion order, so the cap forgets
  // the chat left longest ago.
  places.delete(key);
  places.set(key, place);
  cap(places);
}

export function savedPlace(key: string): Place | undefined {
  return places.get(key);
}

/**
 * What a thread had on screen when it was switched away from: the cache holds
 * the newest window, not the pages the reader scrolled back to, and rebuilding
 * from the cache alone would put them at the top of a different slice.
 */
export interface MountedWindow {
  epoch: number;
  sig: string;
  messages: ChatMessage[];
  truncated: boolean;
  anchor: number | null;
  reachedStart: boolean;
}

const windows = new Map<string, MountedWindow>();

export function savedWindow(key: string, sig: string, epoch: number): MountedWindow | undefined {
  const saved = windows.get(key);
  return saved !== undefined && saved.sig === sig && saved.epoch === epoch ? saved : undefined;
}

export function rememberWindow(key: string, window: MountedWindow): void {
  windows.delete(key);
  windows.set(key, window);
  cap(windows);
}

/** A cache cleanup invalidates the windows of every older generation. */
export const EMPTY_PAGE_LIMIT = OLDER_EMPTY_PAGES;
