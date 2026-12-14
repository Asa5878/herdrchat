import {
  DEMO_WORKSPACES,
  demoPanes,
  demoTabId,
  demoTabs,
  replyLine,
  transcriptFor,
  userLine,
} from "../../src/lib/demo/fixtures";
import { decodeSnapshot } from "../../src/lib/herdr/models";
import { DEMO_PHRASES, DEMO_TABLE_REPLY } from "../../src/lib/demo/scenarios";
import { splitImages } from "../../src/lib/transcript/images";

const agents = DEMO_WORKSPACES.flatMap((w) =>
  demoPanes(w).map((p) => ({
    workspace_id: w.workspaceId,
    tab_id: demoTabId(w, p.paneId),
    pane_id: p.paneId,
    terminal_id: p.paneId,
    cwd: p.cwd,
    agent: p.agent ?? "claude",
    agent_status: p.agentStatus,
    title: p.title,
    agent_session: { kind: "id", value: p.paneId },
  }))
);
export const demo = decodeSnapshot({
  agents,
  panes: [
    ...agents,
    ...DEMO_WORKSPACES.flatMap((w) =>
      (w.shellPanes ?? []).map((p) => ({
        workspace_id: w.workspaceId,
        tab_id: demoTabId(w, p.paneId),
        pane_id: p.paneId,
        terminal_id: p.terminalId,
        cwd: p.cwd,
        title: p.title,
      }))
    ),
  ],
  workspaces: DEMO_WORKSPACES.map((w) => ({
    workspace_id: w.workspaceId,
    label: w.label,
    agent_status: w.agentStatus,
    number: w.number,
    active_tab_id: demoTabId(w, w.paneId),
  })),
  layouts: DEMO_WORKSPACES.flatMap((w) =>
    demoTabs(w).map((tab) => ({
      workspace_id: w.workspaceId,
      tab_id: demoTabId(w, tab.panes[0]!.paneId),
      focused_pane_id: tab.focusedPaneId ?? tab.panes[0]?.paneId,
      zoomed: tab.zoomed === true,
      panes: tab.panes.map(({ paneId, rect: [x, y, width, height] }) => ({
        pane_id: paneId,
        rect: { x, y, width, height },
      })),
    }))
  ),
  tabs: DEMO_WORKSPACES.flatMap((w) =>
    demoTabs(w).map((tab, index) => ({
      number: index + 1,
      workspace_id: w.workspaceId,
      label: tab.label,
      tab_id: demoTabId(w, tab.panes[0]!.paneId),
    }))
  ),
});
const changes = new Map<string, string>();
export function demoHistory(id: string) {
  const contents = transcriptFor(id) + "\n" + (changes.get(id) ?? "");
  return { contents, stamp: String(contents.length), truncated: false };
}
export function demoPrompt(id: string, text: string) {
  const now = new Date().toISOString();
  const asked = splitImages(text).text;
  const reply = asked.includes(DEMO_PHRASES.table)
    ? DEMO_TABLE_REPLY
    : `You said “${asked.slice(0, 80)}”. This reply stays in the demo.`;
  changes.set(
    id,
    (changes.get(id) ?? "") +
      userLine(text, crypto.randomUUID(), now) +
      "\n" +
      replyLine(reply, crypto.randomUUID(), now) +
      "\n"
  );
}
