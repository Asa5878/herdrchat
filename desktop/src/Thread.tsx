import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkPaths from "./remarkPaths";
import {
  ArrowDown,
  ArrowUpCircle,
  ChevronLeft,
  History as HistoryIcon,
  Images,
  RefreshCw,
  Square,
  SquareTerminal,
  Wrench,
  X,
} from "lucide-react";
import { promptWithImages } from "../../src/lib/transcript/images";
import { parseTranscript } from "../../src/lib/transcript/parser";
import { displayText, imagePaths, type ChatMessage } from "../../src/lib/transcript/message";
import { returnAction } from "../../src/lib/composerKeys";
import { continueWindow } from "../../src/lib/transcript/window";
import {
  threadItems,
  toolRunSummary,
  toolCallLine,
  subagentInput,
  type ThreadItem,
} from "../../src/lib/threadItems";
import { scrollStep, type ScrollEvent, type ScrollMode } from "../../src/lib/threadScroll";
import { openExternal, send, type Host, type Row } from "./host";
import {
  EMPTY_PAGE_LIMIT,
  OLDER_LINES,
  commitHistory,
  olderHistory,
  rememberPlace,
  rememberWindow,
  savedPlace,
  savedWindow,
  seedHistory,
  signature,
  syncHistory,
  threadKey,
} from "./threadHistory";

export interface ThreadSettings {
  showToolActivity: boolean;
  showThinking: boolean;
  returnSends: boolean;
  showSidechain: boolean;
}

/** Where a scroll event is close enough to the top to pull a page. */
const PAGE_AT_TOP_PX = 64;
/** A failed page waits before the next scroll asks the host again. */
const OLDER_RETRY_MS = 2_000;

const Item = memo(function Item({
  item,
  settings,
  cwd,
  onError,
}: {
  item: ThreadItem;
  settings: ThreadSettings;
  /** The pane's folder, which a relative link in the reply is relative to. */
  cwd: string;
  onError: (message: string) => void;
}) {
  switch (item.kind) {
    case "shell":
      return (
        <div className="shell">
          <strong>$ {item.command}</strong>
          <pre>
            {item.stdout}
            {item.stderr}
          </pre>
        </div>
      );
    case "tools": {
      // Thinking is its own setting, not a corner of tool activity: a turn that
      // is nothing but thought still has something to show with tools hidden.
      const calls = settings.showToolActivity ? item.calls : [];
      const thoughts = settings.showThinking ? item.thoughts : [];
      if (calls.length === 0 && thoughts.length === 0) return null;
      const callsBody = calls.map((call) => {
        const { verb, detail } = toolCallLine(call);
        return (
          <details key={call.key}>
            <summary className={call.failed ? "failed" : ""}>
              {verb} {detail}
            </summary>
            <pre>
              {call.input}
              {"\n"}
              {call.result}
            </pre>
          </details>
        );
      });
      const thoughtsBody = thoughts.map((thought, i) => <pre key={i}>{thought}</pre>);
      return (
        <details>
          <summary>{toolRunSummary(calls, thoughts.length)}</summary>
          {callsBody}
          {thoughtsBody}
        </details>
      );
    }
    case "workflow":
    case "subagent":
      return (
        <details className="delegation">
          <summary>
            {item.kind === "workflow"
              ? item.name
              : subagentInput(item.call).description || item.call.name}
            <small>{item.delegation.state}</small>
          </summary>
          <pre>{item.delegation.result || item.call.result}</pre>
        </details>
      );
    default: {
      const message = item.message;
      const text = displayText(message);
      return (
        <article className={item.kind}>
          {imagePaths(message).map((path, i) =>
            path ? (
              <small key={i}>
                <button
                  type="button"
                  className="fileLink"
                  onClick={() =>
                    void openExternal(path, cwd).catch((e) => onError(String(e)))
                  }
                >
                  {path}
                </button>
              </small>
            ) : (
              <small key={i}>Image</small>
            )
          )}
          {item.kind === "agent" ? (
            <Markdown
              skipHtml
              remarkPlugins={[remarkGfm, remarkPaths]}
              components={{
                a: ({ href, children }) => (
                  <a
                    className="link"
                    href={href}
                    onClick={(event) => {
                      event.preventDefault();
                      if (href) void openExternal(href, cwd).catch((e) => onError(String(e)));
                    }}
                  >
                    {children}
                  </a>
                ),
                img: ({ alt }) => <span>{alt}</span>,
                table: ({ children }) => (
                  <div className="tableScroll">
                    <table>{children}</table>
                  </div>
                ),
              }}
            >
              {text}
            </Markdown>
          ) : (
            text
          )}
          {item.kind === "user" && message.timestamp && (
            <time>
              {new Date(message.timestamp).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          )}
        </article>
      );
    }
  }
});

/**
 * The list's mode and place. It lives here rather than in the rows because the
 * reader is either following the end or reading, and only their own scrolls and
 * asks change that (see `threadScroll`).
 */
function useThreadScroll(key: string) {
  const list = useRef<HTMLDivElement>(null);
  const mode = useRef<ScrollMode>(savedPlace(key)?.mode ?? "following");
  const restored = useRef(false);
  const [reading, setReading] = useState(mode.current === "reading");

  function remember() {
    if (list.current) {
      rememberPlace(key, { top: list.current.scrollTop, mode: mode.current });
    }
  }
  function step(event: ScrollEvent) {
    const next = scrollStep(mode.current, event, 48);
    mode.current = next.mode;
    setReading(next.mode === "reading");
    if (next.toEnd && list.current) list.current.scrollTop = list.current.scrollHeight;
  }
  /** Put the reader back where they left this chat, once its first window is on screen. */
  function restore() {
    if (restored.current || !list.current) return;
    restored.current = true;
    const place = savedPlace(key);
    list.current.scrollTop = place?.mode === "reading" ? place.top : list.current.scrollHeight;
    remember();
  }
  useLayoutEffect(() => {
    const node = list.current!;
    const observer = new ResizeObserver(() => step({ kind: "resized" }));
    observer.observe(node);
    observer.observe(node.firstElementChild!);
    return () => {
      observer.disconnect();
      remember();
    };
  }, []);
  return { list, reading, step, restore, remember };
}

type WindowData = { messages: ChatMessage[]; truncated: boolean };

function Messages({
  data,
  settings,
  canLoadOlder,
  loadingOlder,
  loadOlder,
  cwd,
  onError,
}: {
  data?: WindowData;
  settings: ThreadSettings;
  canLoadOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  cwd: string;
  onError: (message: string) => void;
}) {
  const items = useMemo(
    () => threadItems(data?.messages ?? [], { showSidechain: settings.showSidechain }),
    [data, settings.showSidechain]
  );
  return (
    <div className="messages">
      {data && (
        <small className="start">
          {canLoadOlder ? (
            <button type="button" disabled={loadingOlder} onClick={loadOlder}>
              {loadingOlder ? "Loading earlier messages…" : "Load earlier messages"}
            </button>
          ) : data.truncated ? (
            "Recent history"
          ) : items.length ? (
            "Beginning of conversation"
          ) : (
            "No messages yet"
          )}
        </small>
      )}
      {items.map(({ item }) => (
        <Item
          key={item.kind === "tools" ? item.runKey : item.key}
          item={item}
          settings={settings}
          cwd={cwd}
          onError={onError}
        />
      ))}
    </div>
  );
}

export function Thread({
  host,
  row,
  drafts,
  back,
  terminal,
  prompts,
  settings,
  toggleTools,
  cacheEpoch,
  onSent,
}: {
  host: Host;
  row: Row;
  drafts: Map<string, string>;
  back: () => void;
  terminal: () => void;
  prompts: string[];
  settings: ThreadSettings;
  toggleTools: () => void;
  cacheEpoch: number;
  onSent: (text: string) => void;
}) {
  const sig = signature(row);
  const memory = threadKey(host, row.key);
  const restored = sig === null ? undefined : savedWindow(memory, sig, cacheEpoch);
  const [data, setData] = useState<WindowData | undefined>(() =>
    restored === undefined
      ? undefined
      : { messages: restored.messages, truncated: restored.truncated }
  );
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const [draft, setDraft] = useState(() => drafts.get(row.key) ?? "");
  const [showPrompts, setShowPrompts] = useState(false);
  const [reachedStart, setReachedStart] = useState(restored?.reachedStart ?? false);
  const [canPage, setCanPage] = useState(
    restored?.anchor !== null && restored?.anchor !== undefined
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [picture, setPicture] = useState<File>();
  const dataRef = useRef<WindowData | undefined>(data);
  /** Message ids on screen, so a re-read page or overlapping window adds nothing twice. */
  const seen = useRef(new Set(restored?.messages.map((message) => message.id) ?? []));
  /** The byte paging up starts from: the cached window's start, or the tail. */
  const anchor = useRef<number | null>(restored?.anchor ?? null);
  /** Where the newest cached window starts, so an append keeps it. */
  const windowStart = useRef<number | null>(restored?.anchor ?? null);
  const started = useRef(restored?.reachedStart ?? false);
  const paging = useRef(false);
  const olderFailedAt = useRef(0);
  const kick = useRef<() => void>(() => undefined);
  const prependHeight = useRef<number | null>(null);
  const { list, reading, step, restore, remember } = useThreadScroll(memory);

  function attach(file?: File) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setActionError("Choose an image under 10 MiB");
      return;
    }
    setActionError("");
    setPicture(file);
  }

  function markStart(done: boolean) {
    started.current = done;
    setReachedStart(done);
  }

  function show(next: WindowData) {
    dataRef.current = next;
    setData(next);
  }

  // What this thread has on screen, so switching away and back does not
  // rebuild it from a cache that no longer holds the pages the reader reached.
  useEffect(() => {
    if (sig === null || data === undefined) return;
    rememberWindow(memory, {
      epoch: cacheEpoch,
      sig,
      messages: data.messages,
      truncated: data.truncated,
      anchor: anchor.current,
      reachedStart: started.current,
    });
  }, [data, reachedStart, memory, sig, cacheEpoch]);

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let running = false;
    let stamp: string | null = null;

    async function poll() {
      if (stopped || running) return;
      running = true;
      if (timer) {
        clearTimeout(timer);
        timer = 0;
      }
      try {
        if (sig === null) {
          setLoadError("Waiting for this session’s history…");
        } else {
          const next = await syncHistory(host, row, sig, stamp);
          if (stopped) return;
          stamp = next.stamp;
          if (next.kind !== "unchanged") {
            const parsed = parseTranscript(next.contents);
            if (next.kind === "window") {
              const current = dataRef.current?.messages ?? [];
              const merged =
                current.length > 0 ? continueWindow(current, parsed) ?? parsed : parsed;
              seen.current = new Set(merged.map((message) => message.id));
              anchor.current = next.startByte;
              windowStart.current = next.startByte;
              show({ messages: merged, truncated: next.truncated });
              setCanPage(true);
              markStart(next.startByte === 0);
              const saved = await commitHistory(
                host,
                row,
                sig,
                next.epoch,
                "replace",
                next.path,
                next.startByte,
                next.endByte,
                parsed
              );
              if (!saved) stamp = null;
            } else {
              const fresh = parsed.filter((message) => !seen.current.has(message.id));
              for (const message of fresh) seen.current.add(message.id);
              if (fresh.length > 0) {
                const current = dataRef.current;
                show({
                  messages: [...(current?.messages ?? []), ...fresh],
                  truncated: current?.truncated ?? true,
                });
              }
              if (anchor.current === null) {
                anchor.current = next.startByte;
                setCanPage(true);
              }
              const saved = await commitHistory(
                host,
                row,
                sig,
                next.epoch,
                "append",
                next.path,
                windowStart.current ?? 0,
                next.endByte,
                parsed
              );
              if (!saved) stamp = null;
            }
          } else {
            if (next.startByte !== null) windowStart.current = next.startByte;
            const place = next.startByte ?? next.cursor;
            if (place !== null) {
              if (anchor.current === null) anchor.current = place;
              setCanPage(true);
            }
          }
          setLoadError("");
        }
      } catch (e) {
        stamp = null;
        if (!stopped) setLoadError(String(e));
      } finally {
        running = false;
      }
      if (!stopped && host !== "Demo") {
        timer = window.setTimeout(() => void poll(), 1500);
      }
    }

    kick.current = () => void poll();
    // Cache, then host: a slow seed landing after an append would otherwise
    // replace messages the tail has already read.
    async function start() {
      if (sig !== null && !dataRef.current) {
        try {
          const cached = await seedHistory(host, row, sig);
          if (!stopped && cached && cached.messages.length > 0) {
            seen.current = new Set(cached.messages.map((message) => message.id));
            anchor.current = cached.startByte ?? cached.cursor;
            windowStart.current = cached.startByte;
            setCanPage(cached.startByte !== null || cached.cursor !== null);
            show({
              messages: cached.messages,
              truncated: cached.startByte === null || cached.startByte > 0,
            });
            markStart(cached.startByte === 0);
          }
        } catch {
          // The sync below is the one that reports why the host read failed.
        }
      }
      if (!stopped) await poll();
    }
    void start();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [host, refresh, sig]);

  // The first window that reaches the screen puts the reader back. A restored
  // window is on screen on the first render, so this runs immediately.
  useLayoutEffect(() => {
    if (data !== undefined) restore();
  }, [data, restore]);

  // A page prepended above the reader must not move the line they are on.
  useLayoutEffect(() => {
    if (prependHeight.current === null || !list.current) return;
    list.current.scrollTop += list.current.scrollHeight - prependHeight.current;
    prependHeight.current = null;
    remember();
  }, [data]);

  // A window shorter than the viewport cannot be scrolled, so nothing would
  // ever ask for the history above it. Fill the screen instead of hiding it.
  useLayoutEffect(() => {
    if (data === undefined || started.current || anchor.current === null) return;
    const el = list.current;
    if (el && el.scrollHeight <= el.clientHeight) void loadOlder();
  }, [data]);

  async function loadOlder() {
    if (paging.current || started.current || anchor.current === null) return;
    if (Date.now() - olderFailedAt.current < OLDER_RETRY_MS) return;
    paging.current = true;
    setLoadingOlder(true);
    try {
      // The resumed cache re-reads its own window first; keep pulling until a
      // page has something the reader has not seen, or the file's start.
      for (let page = 0; page < EMPTY_PAGE_LIMIT; page += 1) {
        const start = anchor.current;
        if (start === null || start <= 0) {
          markStart(true);
          break;
        }
        const older = await olderHistory(host, row, start, OLDER_LINES);
        anchor.current = older.startByte;
        if (older.reachedStart) markStart(true);
        const parsed = parseTranscript(older.contents);
        const fresh = parsed.filter((message) => !seen.current.has(message.id));
        if (fresh.length > 0) {
          for (const message of fresh) seen.current.add(message.id);
          const current = dataRef.current;
          if (current !== undefined) {
            prependHeight.current = list.current?.scrollHeight ?? null;
            show({ messages: [...fresh, ...current.messages], truncated: !older.reachedStart });
          }
          break;
        }
        if (older.reachedStart) break;
      }
    } catch {
      olderFailedAt.current = Date.now();
    } finally {
      paging.current = false;
      setLoadingOlder(false);
    }
  }

  function change(text: string) {
    setDraft(text);
    if (text) drafts.set(row.key, text);
    else drafts.delete(row.key);
  }

  async function submit(stop = false) {
    if (busy || (!stop && !draft.trim() && !picture)) return;
    setBusy(true);
    setActionError("");
    try {
      if (stop) await invoke("interrupt", { target: row.target });
      else {
        const typed = draft;
        const path =
          picture &&
          (host === "Demo"
            ? "/home/demo/.cache/herdrchat/uploads/demo.png"
            : await invoke<string>("save_picture", await picture.arrayBuffer()));
        await send(host, row, promptWithImages(typed, path ? [path] : []));
        setPicture(undefined);
        if (drafts.get(row.key) === typed) change("");
        step({ kind: "wantsEnd" });
        onSent(typed);
      }
      void kick.current();
    } catch (e) {
      setActionError(String(e));
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  }

  function onReturn(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const action = returnAction({
      source: "hardware",
      returnSends: settings.returnSends,
      shift: event.shiftKey,
      option: event.altKey,
      command: event.metaKey || event.ctrlKey,
      draftEmpty: !draft.trim() && !picture,
      disabled: busy,
    });
    if (action === "send") {
      event.preventDefault();
      void submit();
    } else if (action === "none") {
      event.preventDefault();
    }
    // "newline" is the textarea's own Enter.
  }

  function reloadThread() {
    // The host may answer unchanged. Keep the visible window and its cursor.
    step({ kind: "wantsEnd" });
    reload((n) => n + 1);
  }

  return (
    <>
      <header className="bar threadHead">
        <button aria-label="Back to chats" className="icon glass back" onClick={back}>
          <ChevronLeft />
        </button>
        <span className="info">
          <strong>{row.title}</strong>
          <small>
            ● {row.space} · {row.name} · {row.status}
          </small>
        </span>
        <button className="icon glass" aria-label="Terminal" title="Terminal" onClick={terminal}>
          <SquareTerminal />
        </button>
        <button
          className="icon glass"
          aria-label="Tool activity"
          title="Tool activity"
          aria-pressed={settings.showToolActivity}
          onClick={toggleTools}
        >
          <Wrench />
        </button>
        <button className="icon glass" aria-label="Reload" title="Reload" onClick={reloadThread}>
          <RefreshCw />
        </button>
      </header>
      <div
        className="scroller"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          step({
            kind: "readerScrolled",
            distanceFromEnd: el.scrollHeight - el.scrollTop - el.clientHeight,
          });
          remember();
          if (el.scrollTop < PAGE_AT_TOP_PX) void loadOlder();
        }}
      >
        <Messages
          data={data}
          settings={settings}
          canLoadOlder={data !== undefined && canPage && !reachedStart}
          loadingOlder={loadingOlder}
          loadOlder={() => void loadOlder()}
          cwd={row.cwd}
          onError={setActionError}
        />
      </div>
      <footer>
        {reading && (
          <button
            className="icon glass jump"
            aria-label="Jump to latest"
            onClick={() => step({ kind: "wantsEnd" })}
          >
            <ArrowDown />
          </button>
        )}
        {loadError && <p role="status">{loadError}</p>}
        {actionError && <p role="alert">{actionError}</p>}
        {showPrompts && prompts.length > 0 && (
          <div role="listbox" aria-label="Recent messages" style={{ display: "grid" }}>
            {prompts.slice(0, 12).map((text, index) => (
              <button
                key={`${index}:${text}`}
                type="button"
                role="option"
                aria-selected={false}
                className="attachment"
                title={text}
                onClick={() => {
                  change(text);
                  setShowPrompts(false);
                  input.current?.focus();
                }}
              >
                {(text.split("\n")[0] ?? text).slice(0, 80)}
              </button>
            ))}
          </div>
        )}
        {picture && (
          <button
            className="attachment"
            aria-label="Remove image"
            disabled={busy}
            onClick={() => setPicture(undefined)}
          >
            {picture.name}
            <X size={16} />
          </button>
        )}
        <div className="composer glass">
          <input
            type="file"
            hidden
            ref={picker}
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              attach(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            className="icon"
            aria-label="Attach image"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <Images size={20} />
          </button>
          <button
            className="icon"
            aria-label="Recent messages"
            title="Recent messages"
            aria-expanded={showPrompts}
            disabled={busy || prompts.length === 0}
            onClick={() => setShowPrompts(!showPrompts)}
          >
            <HistoryIcon size={20} />
          </button>
          <textarea
            onPaste={(e) => {
              const file = e.clipboardData.files[0];
              if (!busy && file?.type.startsWith("image/")) {
                e.preventDefault();
                attach(file);
              }
            }}
            aria-label="Message"
            placeholder="Message"
            ref={input}
            value={draft}
            rows={Math.min(5, draft.split("\n").length)}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onReturn}
          />
          {host !== "Demo" && row.status === "working" && (
            <button
              className="icon"
              aria-label="Interrupt agent"
              disabled={busy}
              onClick={() => void submit(true)}
            >
              <Square size={17} />
            </button>
          )}
          <button
            className="icon"
            aria-label="Send"
            disabled={(!draft.trim() && !picture) || busy}
            onClick={() => void submit()}
          >
            <ArrowUpCircle size={26} />
          </button>
        </div>
        {loadingOlder && <p role="status">Loading older messages…</p>}
      </footer>
    </>
  );
}
