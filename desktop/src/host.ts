import { invoke, isTauri } from "@tauri-apps/api/core";
import { agentSpec } from "../../src/lib/herdr/agents";
import { buildSummaries, type CachedPreview } from "@/lib/chatSummaries";
import { observeOne, type ChatActivityRecord } from "@/lib/chatActivity";
import { listChats, type ListedChat } from "@/lib/listedChat";
import { dropStalePreviews, refreshPreviews } from "@/lib/previews";
import { latestPreviewMessage } from "@/lib/transcript/store";
import type { ChatMessage } from "@/lib/transcript/message";
import { agentRows } from "@/lib/agentRows";
import {
  agentName,
  decodeSnapshot,
  type AgentInfo,
  type Pane,
  type Snapshot,
} from "../../src/lib/herdr/models";
import { TERMINAL_ROW_TITLE } from "@/lib/terminal/rows";
import { rowContext, rowTitle, terminalContext } from "@/lib/rowText";
import { demo, demoHistory, demoPrompt } from "./demo";

export const native = isTauri();
export type Host = "Local Mac" | "Local computer" | "Demo";
export const local: Host = /Mac/.test(navigator.platform) ? "Local Mac" : "Local computer";
export const snapshot = async (host: Host) =>
  host === "Demo" ? demo : decodeSnapshot(await invoke("snapshot"));

type Target = {
  paneId: string;
  terminalId: string;
  agent: string | null;
  session: string | null;
  kind: string | null;
};

function targetOf(pane: Pane, agent: AgentInfo | undefined): Target {
  return {
    paneId: pane.paneId,
    terminalId: pane.terminalId ?? "",
    agent: pane.agent,
    session: agent?.agentSession?.value ?? null,
    kind: agent?.agentSession?.kind ?? null,
  };
}

function conversationRows(summaries: ListedChat[], agents: AgentInfo[]) {
  const byId = new Map(agents.map((a) => [a.paneId, a]));
  const chats = agentRows(summaries).flatMap((summary) => {
    const pane = summary.panes[0];
    if (!pane) return [];
    const agent = pane.agent;
    const target = targetOf(agent, agent);
    return [
      {
        ...agent,
        title: rowTitle(summary),
        context: rowContext(summary),
        space: summary.title,
        name: agentName(agent.agent),
        status: pane.status,
        reader: agentSpec(agent.agent)?.reader,
        chatKey: summary.chatKey,
        sessionSig: pane.sessionSig,
        timestamp: pane.preview?.timestamp,
        target,
        key: JSON.stringify(target),
      },
    ];
  });
  const terminals = summaries.flatMap((summary) =>
    summary.shellPanes.map(({ pane, processName }) => {
      const target = targetOf(pane, byId.get(pane.paneId));
      return {
        ...pane,
        title: TERMINAL_ROW_TITLE,
        context: terminalContext(pane, processName),
        space: summary.title,
        name: agentName(pane.agent),
        status: pane.agentStatus,
        reader: undefined,
        chatKey: null,
        sessionSig: null,
        timestamp: null,
        target,
        key: JSON.stringify(target),
      };
    })
  );
  return [...chats, ...terminals];
}
export type Row = ReturnType<typeof conversationRows>[number];
export function conversations(summaries: ListedChat[], agents: AgentInfo[]) {
  return new Map(conversationRows(summaries, agents).map((row) => [row.paneId, row]));
}

export function sidebarSource(host: Host, id: string, saved: ChatActivityRecord[]) {
  let previews = new Map<string, CachedPreview>();
  let stamps = new Map<string, string>();
  const seqs = new Map<string, number>();
  const tick = { current: 0 };
  const activity = new Map(saved.map((a) => [a.paneId, a]));
  return async (data: Snapshot, stopped: () => boolean) => {
    const agents = new Map(data.agents.map((agent) => [agent.paneId, agent]));
    dropStalePreviews(data.agents, previews);
    for (const key of stamps.keys()) if (!previews.has(key)) stamps.delete(key);
    const fresh = new Map(previews);
    const checked = new Map(stamps);
    await refreshPreviews(
      {
        async latestMessages(batch) {
          const requests = batch.flatMap((req) => {
            const agent = agents.get(req.key ?? "");
            if (!agent) return [];
            return [
              {
                target: targetOf(agent, agent),
                reader: agentSpec(agent.agent)?.reader,
                previous: stamps.get(agent.paneId),
              },
            ];
          });
          const windows: Record<string, { stamp: string; contents: string }> =
            host === "Demo"
              ? Object.fromEntries(
                  requests.map(({ target }) => [target.paneId, demoHistory(target.paneId)])
                )
              : await invoke("previews", { requests });
          const messages = new Map<string, ChatMessage>();
          // Leave the webview time for input when a cold sweep returns many 48 KB tails.
          let count = 0;
          for (const [key, value] of Object.entries(windows)) {
            if (stopped()) break;
            const message = latestPreviewMessage(value.contents);
            if (message) {
              messages.set(key, message);
              checked.set(key, value.stamp);
            }
            if (++count % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
          }
          return messages;
        },
      },
      data.agents,
      fresh,
      tick,
      host === "Demo",
      seqs
    );
    if (stopped()) return;
    previews = fresh;
    stamps = checked;
    const now = Date.now();
    const changed: ChatActivityRecord[] = [];
    for (const agent of data.agents) {
      const old = activity.get(agent.paneId);
      const row = observeOne(id, agent, old, previews.get(agent.paneId), now);
      if (row !== old) {
        activity.set(agent.paneId, row);
        changed.push(row);
      }
    }
    const summaries = listChats(
      buildSummaries(
        data.workspaces ?? [],
        data.agents,
        previews,
        data.restoreErrors,
        data.panes,
        new Map(),
        { tabs: data.tabs, layouts: data.layouts },
        activity
      ),
      id,
      null
    );
    return { summaries, changed, now };
  };
}

export async function send(host: Host, row: Row, text: string) {
  if (host === "Demo") return demoPrompt(row.paneId, text);
  await invoke("prompt", { target: row.target, text });
}

/**
 * Opens a message's link or file the way the system does. The browser preview
 * has no files to open, so only web and mail links leave it.
 */
export async function openExternal(href: string, cwd: string) {
  if (!native) {
    if (/^(https?:|mailto:)/i.test(href)) window.open(href, "_blank", "noopener");
    return;
  }
  await invoke("open_external", { target: href, cwd });
}
