import { useState, type ReactNode } from "react";
import {
  Asterisk,
  BellOff,
  Circle,
  CircleAlert,
  Layers,
  Loader,
  Pin,
  SquareTerminal,
} from "lucide-react";
import { isAgentRow, isAgentUnread, agentPrefRow } from "@/lib/agentRows";
import { spaceCardMode } from "@/lib/chatGroups";
import { chatListRows } from "@/lib/chatListRows";
import { activePref, prefSource, type ChatPref } from "@/lib/chatPrefs";
import { titledBySession } from "@/lib/chatTitle";
import { isChatUnread, isPaneUnread } from "@/lib/chatUnread";
import { doingGraceMs } from "@/lib/doing";
import { formatListTime } from "@/lib/formatListTime";
import type { ListedChat } from "@/lib/listedChat";
import { pinOrder, prefKey, refsOf, type PrefRow } from "@/lib/rowPrefs";
import {
  paneContext,
  paneTitle,
  rowContext,
  rowTitle,
  spaceStats,
  spaceTitle,
  rowPreview,
} from "@/lib/rowText";
import { spaceLayoutModel } from "@/lib/spaces/layout";
import type { ThreadRead } from "@/lib/unread";
import type { Row } from "./host";
import type { Options, SetOption } from "./storage";
import { Sheet } from "./Settings";

type Menu = {
  space: ListedChat;
  ref: PrefRow;
  title: string;
  targets: Row[];
  view: "actions" | "rename" | "close" | "layout";
};
export function Sidebar({
  summaries,
  rows,
  query,
  selected,
  open,
  options,
  set,
  now,
  prefs,
  reads,
  update,
  change,
}: {
  summaries: ListedChat[];
  rows: Map<string, Row>;
  query: string;
  selected?: Row;
  open: (row: Row) => void;
  options: Options;
  set: SetOption;
  now: number;
  prefs: Map<string, ChatPref>;
  reads: Map<string, ThreadRead>;
  update: (key: string, pref: ChatPref) => void;
  change: (id: string, targets: Row[], action: "rename" | "close", label?: string) => Promise<void>;
}) {
  const [menu, show] = useState<Menu>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mode = options.listMode;
  const source = (ref: PrefRow, kind: "pin" | "mute") => prefSource(prefs, refsOf(ref), kind);
  const pinned = pinOrder(summaries, (ref) => {
    const target = source(ref, "pin");
    return target ? prefs.get(target.key)?.pinnedAt ?? null : null;
  });
  const items = chatListRows(
    mode,
    summaries,
    query,
    pinned,
    true,
    now,
    doingGraceMs(options.doingHours),
    options.recentLimit
  );
  const folded = options.folded.split(",").filter(Boolean);
  const sections: ReactNode[] = [];
  let closed = false;
  let group = "";
  const opened = selected?.chatKey ?? null;
  function toggle(ref: PrefRow, kind: "pin" | "mute") {
    const from = source(ref, kind);
    const key = from?.key ?? prefKey(ref);
    const sessionSig = from?.sessionSig ?? ref.sessionSig;
    if (!sessionSig) return;
    const old = activePref(prefs, key, sessionSig);
    update(key, {
      sessionSig,
      pinnedAt: kind === "pin" ? (from ? null : Date.now()) : old?.pinnedAt ?? null,
      muted: kind === "mute" ? !from : old?.muted ?? false,
    });
    show(undefined);
  }
  for (const item of items) {
    if (item.kind === "group") {
      group = item.id;
      const key = `${mode}:${group}`;
      closed = folded.includes(key) && !query.trim();
      sections.push(
        <button
          key={key}
          className={`group ${group === "needs-you" ? "attention" : ""}`}
          aria-expanded={!closed}
          onClick={() =>
            set(
              "folded",
              (folded.includes(key) ? folded.filter((x) => x !== key) : [...folded, key]).join(",")
            )
          }
        >
          {item.title}
          <span />
          {item.count}
        </button>
      );
      continue;
    }
    if (closed) continue;
    const s = item.summary;
    if (item.kind === "tab") {
      sections.push(
        <div className="tab" key={`${group}:${item.tabId}`}>
          {item.label}
        </div>
      );
      continue;
    }
    const space = isAgentRow(s) ? s.workspace : s;
    const layout = item.kind === "chat" && spaceCardMode(s) === "space";
    const terminal = item.kind === "terminal";
    const pane = item.kind === "pane" ? item.pane : undefined;
    const id = terminal ? item.terminal.paneId : pane?.paneId ?? s.panes[0]?.paneId;
    const row = !layout && id ? rows.get(id) : undefined;
    const ref = pane && s.panes.length > 1 ? agentPrefRow(s, pane) : s;
    const muted = source(ref, "mute") !== null;
    const unread =
      !muted &&
      !terminal &&
      (pane
        ? isPaneUnread(s, pane, reads, opened)
        : isAgentRow(s)
        ? isAgentUnread(s, reads, opened)
        : isChatUnread(s, reads, opened));
    const title = layout
      ? spaceTitle(s)
      : terminal
      ? row?.title
      : pane
      ? titledBySession(pane)
        ? paneTitle(s, pane)
        : null
      : rowTitle(s);
    const context = layout
      ? spaceStats(s)
      : terminal
      ? row?.context
      : pane
      ? paneContext(pane)
      : rowContext(s);
    const status = row?.status ?? s.status;
    const Icon = layout ? Layers : terminal ? SquareTerminal : Asterisk;
    const Status = status === "blocked" ? CircleAlert : status === "working" ? Loader : Circle;
    const info = pane ?? s;
    const time = terminal ? null : info.preview?.timestamp ?? info.activityAt;
    const snippet = rowPreview(info).preview;
    const display = (view: Menu["view"]) => {
      setError("");
      show({
        space,
        ref,
        title: title || spaceTitle(space),
        targets: [...rows.values()].filter((r) => r.workspaceId === space.workspaceId),
        view,
      });
    };
    const nested = !!pane || (terminal && !item.standalone);
    sections.push(
      <button
        key={`${group}:${layout ? "space:" + s.workspaceId : id ?? s.workspaceId}`}
        className={`card ${status} ${nested ? "nested" : ""}`}
        aria-pressed={!!row && row.key === selected?.key}
        aria-haspopup={layout ? "dialog" : undefined}
        onClick={() => (row ? open(row) : display(layout ? "layout" : "actions"))}
        onContextMenu={(e) => {
          e.preventDefault();
          e.currentTarget.focus();
          display("actions");
        }}
        onKeyDown={(e) => {
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            display("actions");
          }
        }}
      >
        <span className="avatar">
          <Icon size={24} />
          {unread && <i aria-label="Unread" />}
        </span>
        <span className="info">
          {title && <strong>{title}</strong>}
          <code>{context}</code>
          {!layout && !terminal && (
            <small title={snippet}>
              {s.restoreError
                ? `Couldn't restore. ${s.restoreError}`
                : status === "blocked"
                ? "Waiting for your input"
                : snippet}
            </small>
          )}
        </span>
        <span className="marks">
          <span>
            {source(ref, "pin") && <Pin aria-label="Pinned" size={13} />}
            {muted && <BellOff aria-label="Muted" size={13} />}
            <Status aria-label={status} size={15} className="status" />
          </span>
          {time != null && (
            <time title={new Date(time).toLocaleString()}>{formatListTime(time)}</time>
          )}
        </span>
      </button>
    );
  }
  return (
    <>
      {sections.length ? (
        sections
      ) : (
        <p>{query.trim() ? "No matching chats" : "No conversations yet"}</p>
      )}
      {menu && (
        <Sheet title={menu.title} close={() => show(undefined)}>
          {menu.view === "actions" ? (
            <div className="actions">
              <button disabled={!menu.ref.sessionSig} onClick={() => toggle(menu.ref, "pin")}>
                {source(menu.ref, "pin") ? "Unpin" : "Pin"}
              </button>
              <button disabled={!menu.ref.sessionSig} onClick={() => toggle(menu.ref, "mute")}>
                {source(menu.ref, "mute") ? "Unmute" : "Mute"}
              </button>
              <button onClick={() => show({ ...menu, view: "layout" })}>Workspace layout</button>
              <button onClick={() => show({ ...menu, view: "rename" })}>Rename workspace</button>
              <button className="danger" onClick={() => show({ ...menu, view: "close" })}>
                Close workspace…
              </button>
            </div>
          ) : menu.view === "layout" ? (
            <>
              {spaceLayoutModel(menu.space).map((tab) => (
                <div key={tab.tabId}>
                  <p>
                    {tab.title}
                    {tab.active ? " · Active" : ""}
                  </p>
                  {tab.panes.length ? (
                    <div className="layout">
                      {tab.panes.map((p) => (
                        <button
                          key={p.paneId}
                          style={{
                            left: `${100 * p.x}%`,
                            top: `${100 * p.y}%`,
                            width: `${100 * p.width}%`,
                            height: `${100 * p.height}%`,
                          }}
                          className={p.focused ? "focused" : ""}
                          onClick={() => {
                            const target = menu.targets.find((r) => r.paneId === p.paneId);
                            if (target && rows.get(p.paneId)?.key === target.key) {
                              open(target);
                              show(undefined);
                            } else setError("Pane changed. Reopen the layout.");
                          }}
                        >
                          {p.label}
                          {p.detail && <small>{p.detail}</small>}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p>No pane geometry reported.</p>
                  )}
                </div>
              ))}
              {!menu.space.tabs.length && !menu.space.layouts.length && <p>No layout reported.</p>}
            </>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const label =
                  menu.view === "rename"
                    ? String(new FormData(e.currentTarget).get("label")).trim()
                    : undefined;
                setBusy(true);
                try {
                  await change(
                    menu.space.workspaceId,
                    menu.targets,
                    menu.view === "rename" ? "rename" : "close",
                    label
                  );
                  show(undefined);
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {menu.view === "rename" ? (
                <label>
                  Workspace name
                  <input name="label" required pattern=".*\S.*" defaultValue={menu.space.title} />
                </label>
              ) : (
                <p>
                  Close “{spaceTitle(menu.space)}”? This stops every running process in all{" "}
                  {menu.targets.length} panes, not just this conversation.
                </p>
              )}
              <button
                className={menu.view === "rename" ? "primary" : "primary destructive"}
                disabled={busy}
              >
                {menu.view === "rename" ? "Save name" : "Close workspace"}
              </button>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </Sheet>
      )}
    </>
  );
}
