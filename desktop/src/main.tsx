import { useEffect, useMemo, useRef, useState, lazy, Suspense, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDown,
  ChevronsLeftRight,
  CircleEllipsis,
  MessageCircle,
  MessagesSquare,
  Monitor,
  Search,
  Server,
  SquarePen,
} from "lucide-react";
import type { Snapshot } from "@/lib/herdr/models";
import { listModeTitle } from "@/lib/listModes";
import { keepUnchanged } from "@/lib/sameShape";
import type { ListedChat } from "@/lib/listedChat";
import { conversations, local, native, snapshot, sidebarSource, type Host, type Row } from "./host";
import { Thread } from "./Thread";
import { Sidebar } from "./Sidebar";
import { Settings, Sheet } from "./Settings";
import {
  addPrompt,
  connection,
  decode,
  encode,
  load,
  save,
  DETAIL_MIN,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  sidebarWidth,
  type Saved,
  type SetOption,
} from "./storage";
import "./theme.css";

const Terminal = lazy(() => import("./Terminal"));
type Selection = { key: string; terminal: boolean };
function App() {
  const [loaded, setLoaded] = useState<{ host: Host; initial: Saved }>();
  const [error, setError] = useState("");
  async function switchHost(host: Host) {
    try {
      const initial = await load(host);
      setLoaded({ host, initial });
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => {
    void switchHost(native ? local : "Demo");
  }, []);
  return (
    <>
      {error && (
        <p role="alert">
          Cannot load saved data: {error} <button onClick={() => location.reload()}>Retry</button>
        </p>
      )}
      {loaded && <Workspace key={loaded.host} {...loaded} switchHost={switchHost} />}
    </>
  );
}
function Workspace({
  host,
  initial,
  switchHost,
}: {
  host: Host;
  initial: Saved;
  switchHost: (host: Host) => void;
}) {
  const [options, setOptions] = useState(() => decode(initial.settings));
  const [prefs, setPrefs] = useState(() => new Map(initial.prefs));
  const [reads, setReads] = useState(() => new Map(initial.reads));
  const [prompts, setPrompts] = useState(initial.prompts);
  const [storageError, report] = useState("");
  const [cacheEpoch, clearCache] = useState(() => Number(initial.settings["history.epoch"]) || 0);
  const [refresh, reload] = useState(0);
  const [state, setState] = useState<{ data: Snapshot; summaries: ListedChat[]; now: number }>();
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [error, setError] = useState("");
  const [computers, setComputers] = useState(false);
  const [query, setQuery] = useState("");
  const [selection, select] = useState<Selection>();
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState(false);
  const pending = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const [drafts] = useState(() => new Map<string, string>());
  const [demoLabels] = useState(() => new Map<string, string | null>());
  const [source] = useState(() => sidebarSource(host, connection(host), initial.activity));
  const mode = options.listMode;
  const theme =
    options.themePreference === "system" ? (dark ? "dark" : "light") : options.themePreference;
  const set: SetOption = (key, value) => {
    setOptions((old) => ({ ...old, [key]: value }));
    void save(host, { kind: "setting", key, value: encode(value) }).catch((e) => report(String(e)));
  };
  // Dragging the sidebar's edge redraws from local state and saves once, on
  // release, so one drag is one write rather than one per pixel.
  const [resizing, setResizing] = useState(false);
  const dragWidth = (clientX: number) =>
    sidebarWidth(Math.min(clientX, window.innerWidth - DETAIL_MIN));
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const changed = () => setDark(media.matches);
    media.addEventListener("change", changed);
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key === "f" &&
        search.current?.offsetWidth &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        search.current.select();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => {
      media.removeEventListener("change", changed);
      document.removeEventListener("keydown", shortcut);
    };
  }, []);
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      try {
        const data = await snapshot(host);
        if (stopped) return;
        const next = await source(data, () => stopped);
        if (!next || stopped) return;
        const { summaries, changed, now } = next;
        if (changed.length)
          void save(host, { kind: "activity", rows: changed }).catch((e) => report(String(e)));
        const visible =
          host !== "Demo"
            ? summaries
            : summaries
                .filter((s) => demoLabels.get(s.workspaceId) !== null)
                .map((s) => ({ ...s, title: demoLabels.get(s.workspaceId) ?? s.title }));
        setState((old) => {
          if (!old) return { data, summaries: visible, now };
          const summaries = keepUnchanged(old.summaries, visible, (s) => s.workspaceId);
          // Recompute relative times and the Working grace window even on quiet hosts.
          if (
            summaries === old.summaries &&
            data.version === old.data.version &&
            now - old.now < 30000
          )
            return old;
          return { data, summaries, now };
        });
        setError("");
        if (pending.current) {
          const row = conversations(visible, data.agents).get(pending.current);
          if (row?.reader) {
            select({ key: row.key, terminal: false });
            pending.current = null;
          }
        }
      } catch (e) {
        if (!stopped) setError(String(e));
      }
      if (!stopped && host !== "Demo") timer = window.setTimeout(poll, 2500);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [source, host, demoLabels, refresh]);
  const rows = useMemo(
    () => (state ? conversations(state.summaries, state.data.agents) : new Map<string, Row>()),
    [state]
  );
  const current = [...rows.values()].find((r) => r.key === selection?.key);
  const term = Boolean(selection?.terminal);
  function open(row: Row) {
    pending.current = null;
    select({ key: row.key, terminal: !row.reader });
  }
  const key = current?.chatKey;
  const sig = current?.sessionSig;
  const timestamp = current?.timestamp;
  useEffect(() => {
    if (!key || !sig || term || computers) return;
    const mark = () => {
      if (document.hidden) return;
      const read = { sessionSig: sig, openedAt: Math.max(Date.now(), timestamp ?? 0) };
      void save(host, { kind: "read", key, ...read })
        .then(() => setReads((old) => new Map(old).set(key, read)))
        .catch((e) => report(String(e)));
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [host, key, sig, timestamp, term, computers]);
  const hosts = (
    <div className="hosts">
      {[local, "Demo" as const].map((h) => (
        <button
          key={h}
          disabled={!native && h === local}
          aria-pressed={h === host}
          onClick={() => {
            if (host !== h) switchHost(h);
            setComputers(false);
          }}
        >
          <Monitor />
          <span>
            <strong>{h}</strong>
            <small>
              {h === "Demo"
                ? "Sample conversations"
                : !native
                ? "Available in the desktop app"
                : "Local Herdr"}
            </small>
          </span>
        </button>
      ))}
    </div>
  );
  return (
    <main
      data-theme={theme}
      style={{ fontSize: options.fontSize, "--side-set": `${options.sidebar}px` } as CSSProperties}
    >
      <div className="workspace" data-open={!!current && !computers}>
        <aside>
          {computers ? (
            <>
              <h1>Computers</h1>
              {hosts}
            </>
          ) : (
            <>
              <header className="sideHead">
                <div className="bar">
                  <h1>
                    <button
                      title="Switch Spaces / Agents"
                      onClick={() => set("listMode", mode === "spaces" ? "agents" : "spaces")}
                    >
                      {listModeTitle(mode)}
                      <ChevronDown size={18} />
                    </button>
                  </h1>
                  {host !== "Demo" && (
                    <button
                      className="icon"
                      aria-label="New chat"
                      title="New chat"
                      onClick={() => setCreating(true)}
                    >
                      <SquarePen />
                    </button>
                  )}
                  <button className="icon" aria-label="Settings" onClick={() => setSettings(true)}>
                    <CircleEllipsis />
                  </button>
                </div>
                <button className="host" onClick={() => setComputers(true)}>
                  <Server size={14} />
                  {host}
                  <ChevronDown size={12} />
                </button>
                <label className="search">
                  <Search size={18} />
                  <input
                    ref={search}
                    type="search"
                    placeholder="Search chats"
                    aria-label="Search chats"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </header>
              <div className="list">
                {error && <p role="alert">{error} Retrying…</p>}
                {storageError && <p role="alert">Could not save: {storageError}</p>}
                {!state && !error && <p>Connecting…</p>}
                {state && (
                  <Sidebar
                    {...{ rows, query, open, options, set, prefs, reads }}
                    now={state.now}
                    summaries={state.summaries}
                    selected={term ? undefined : current}
                    update={(key, pref) => {
                      setPrefs((old) => new Map(old).set(key, pref));
                      void save(host, { kind: "pref", key, ...pref }).catch((e) =>
                        report(String(e))
                      );
                    }}
                    change={async (id, targets, action, label) => {
                      if (host === "Demo") demoLabels.set(id, label ?? null);
                      else
                        await invoke("change_workspace", {
                          id,
                          targets: targets.map((r) => r.target),
                          action,
                          label,
                        });
                      if (action === "close" && current?.workspaceId === id) select(undefined);
                      reload((n) => n + 1);
                    }}
                  />
                )}
              </div>
            </>
          )}
          <nav>
            <button aria-pressed={!computers} onClick={() => setComputers(false)}>
              <MessagesSquare />
              Chats
            </button>
            <button aria-pressed={computers} onClick={() => setComputers(true)}>
              <Monitor />
              Computers
            </button>
          </nav>
          <div
            className="grip"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuenow={options.sidebar}
            aria-valuemin={SIDEBAR_MIN}
            aria-valuemax={SIDEBAR_MAX}
            tabIndex={0}
            onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
              // Without this the drag also sweeps a text selection across the list.
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              setResizing(true);
            }}
            onPointerMove={(event) => {
              if (!resizing) return;
              const width = dragWidth(event.clientX);
              setOptions((old) => (old.sidebar === width ? old : { ...old, sidebar: width }));
            }}
            onPointerUp={(event) => {
              if (!resizing) return;
              setResizing(false);
              set("sidebar", dragWidth(event.clientX));
            }}
            onPointerCancel={() => setResizing(false)}
            // A double click is how the system's own split views go back to
            // their default; dragging back to it is never exact.
            onDoubleClick={() => set("sidebar", SIDEBAR_DEFAULT)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              set("sidebar", dragWidth(options.sidebar + (event.key === "ArrowRight" ? 16 : -16)));
            }}
          >
            <ChevronsLeftRight />
          </div>
        </aside>
        <section className="detail">
          {current ? (
            <div className="pane" key={current.key}>
              {current.reader && (
                <div className="pane" hidden={term}>
                  <Thread
                    key={`${cacheEpoch}:${current.chatKey}`}
                    host={host}
                    row={current}
                    drafts={drafts}
                    back={() => select(undefined)}
                    terminal={() => select({ key: current.key, terminal: true })}
                    settings={options}
                    prompts={prompts}
                    cacheEpoch={cacheEpoch}
                    toggleTools={() => set("showToolActivity", !options.showToolActivity)}
                    onSent={(text) => {
                      if (text.trim()) {
                        setPrompts((old) => addPrompt(old, text));
                        void save(host, { kind: "prompt", text, at: Date.now() }).catch((e) =>
                          report(String(e))
                        );
                      }
                      reload((n) => n + 1);
                    }}
                  />
                </div>
              )}
              {term && (
                <Suspense fallback={<p>Opening terminal…</p>}>
                  <Terminal
                    options={options}
                    dark={dark}
                    row={current}
                    host={host}
                    back={() =>
                      select(current.reader ? { key: current.key, terminal: false } : undefined)
                    }
                  />
                </Suspense>
              )}
            </div>
          ) : (
            <div className="empty">
              <MessageCircle size={52} strokeWidth={1.5} />
              <h2>{selection ? "Session changed" : "Select a conversation"}</h2>
              <p>
                {selection
                  ? "Select a conversation again to continue."
                  : "Choose a chat on the left, or start a new one."}
              </p>
            </div>
          )}
        </section>
        {settings && (
          <Settings
            host={host}
            server={state?.data.version}
            options={options}
            set={set}
            promptCount={prompts.length}
            close={() => setSettings(false)}
            clear={async (kind) => {
              await save(host, { kind });
              if (kind === "clearPrompts") setPrompts([]);
              else {
                // Don't immediately seed an open chat and refill the database.
                if (current?.reader) select(undefined);
                clearCache((n) => n + 1);
              }
            }}
          />
        )}
        {creating && (
          <NewChat
            close={() => setCreating(false)}
            created={(id) => {
              pending.current = id;
              setCreating(false);
            }}
          />
        )}
      </div>
    </main>
  );
}

function NewChat({ close, created }: { close: () => void; created: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet title="New chat" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setBusy(true);
          setError("");
          try {
            created(await invoke<string>("new_chat", Object.fromEntries(data)));
          } catch (err) {
            setError(String(err));
            setBusy(false);
          }
        }}
      >
        <label>
          Agent
          <select name="agent">
            <option value="claude">Claude</option>
            <option value="codex">Codex</option>
          </select>
        </label>
        <label>
          Project folder
          <input name="cwd" required placeholder="Absolute folder path" />
        </label>
        <p>Only start an agent in a folder you trust.</p>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "Starting…" : "Start chat"}
        </button>
      </form>
    </Sheet>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
