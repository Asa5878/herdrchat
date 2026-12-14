import { chatGroupTitle, type ChatGroupId, type ChatListItem } from '../chatGroups';
import { terminalContext } from '../rowText';
import type { ChatSummary } from '../chatSummaries';
import { agentName, type AgentStatus } from '../herdr/models';
import { groupByTab } from '../spaces/tabGroups';
import { paneKind, type TerminalPaneKind } from './command';
import type { TerminalPane } from './rows';

/**
 * The chats list's terminal rows: the panes that are not chats, under their
 * workspace's card (Spaces), or as rows of their own for an agent the app has
 * no reader for (Agents). Shared by the phone and the desktop app.
 */

/** A pane's terminal row under its workspace's card. */
export interface TerminalListItem<S extends ChatSummary = ChatSummary> {
  kind: 'terminal';
  summary: S;
  terminal: S['shellPanes'][number];
  first: boolean;
  last: boolean;
  /** Under no card (the Agents view): no rail, no indent. */
  standalone?: boolean;
}

export type ListItemWithTerminals<S extends ChatSummary = ChatSummary> = ChatListItem<S> | TerminalListItem<S>;

/**
 * The chats' rows with each workspace's terminal rows after its agents' rows,
 * on the one rail under the card: the first of all of them reaches up to the
 * card and the last of all of them ends the rail, so an agent's row that was
 * the last is not any more once a terminal follows it.
 *
 * When those rows sit in two or more of the workspace's tabs, they are
 * listed tab by tab (`groupByTab`), each tab's agents then its terminals,
 * with a `tab` item where each tab starts: a line between tabs, and the
 * tab's label when it has one. They used to be every agent and then every
 * shell, so a dev server alone in a tab of its own read as if it sat beside
 * the agents. The rail stays the card's, from the card to its last row,
 * through the lines.
 *
 * For the workspaces view only. A view of agents lists agents; a shell is
 * not one, and its row would be under no card.
 *
 * Where no terminal can open (`terminalAvailable` false, Android) a shell has
 * no row, since every one would lead to a screen saying so; an agent the app
 * has no reader for keeps its row, or it would be in no list at all.
 */
export function withTerminalRows<S extends ChatSummary>(
  rows: readonly ChatListItem<S>[],
  terminalAvailable: boolean
): ListItemWithTerminals<S>[] {
  type Member = Extract<ChatListItem<S>, { kind: 'pane' }> | TerminalListItem<S>;
  const out: ListItemWithTerminals<S>[] = [];
  /** The workspace card whose rows are being listed, with its agents' rows so far. */
  let open: S | null = null;
  let panes: Member[] = [];
  const flush = () => {
    if (open === null) return;
    const summary = open;
    const members: Member[] = [
      ...panes,
      ...summary.shellPanes
        .filter((terminal) => terminalAvailable || terminal.pane.agent !== null)
        .map((terminal): Member => ({ kind: 'terminal', summary, terminal, first: false, last: false })),
    ];
    const groups = groupByTab(members, (row) => (row.kind === 'pane' ? row.pane.agent.tabId : row.terminal.pane.tabId), summary.tabs);
    const ordered = groups.length > 1 ? groups.flatMap((group) => group.rows) : members;
    const tabStarts = new Map(groups.length > 1 ? groups.map((group, index) => [group.rows[0], { group, first: index === 0 }] as const) : []);
    /** Whether a tab item leads: its rail reaches up to the card, so the row under it starts at its own top. */
    let tabItemFirst = false;
    ordered.forEach((row, index) => {
      const start = tabStarts.get(row);
      // The first tab under the card has no line above it, so without a
      // label it has nothing to draw.
      if (start !== undefined && !(start.first && start.group.heading === null)) {
        out.push({ kind: 'tab', summary, tabId: start.group.tabId, label: start.group.heading, first: start.first });
        if (index === 0) tabItemFirst = true;
      }
      // Under a leading tab item the row's rail starts at its own top: two
      // translucent hairlines over one gap would show as a darker step.
      out.push({ ...row, first: index === 0 && !tabItemFirst, last: index === ordered.length - 1 });
    });
    open = null;
    panes = [];
  };
  for (const row of rows) {
    if (row.kind === 'pane') {
      panes.push(row);
      continue;
    }
    flush();
    if (row.kind === 'chat') open = row.summary;
    out.push(row);
  }
  flush();
  return out;
}

/** The Agents view's groups, in order: Doing and Recently stand in for Working. */
const AGENT_GROUPS: readonly ChatGroupId[] = ['pinned', 'needs-you', 'doing', 'recently', 'idle'];

/**
 * The Agents view's rows, with each agent the app has no reader for as a
 * terminal row of its own, in the group its status puts it in. A working one
 * goes in Doing, which took Working's place there; any other in Idle, or with
 * Needs you when the agent is blocked. It hangs under no card, so it is drawn
 * standalone, and a search finds it by its agent, folder, title or workspace
 * as it finds an agent's row.
 */
export function withAgentTerminals<S extends ChatSummary>(
  rows: readonly ListItemWithTerminals<S>[],
  summaries: readonly S[],
  query: string
): ListItemWithTerminals<S>[] {
  const needle = query.trim().toLowerCase();
  const terminals = summaries.flatMap((summary) => summary.shellPanes
    .filter(({ pane }) => pane.agent !== null && (needle === '' ||
      [pane.agent, agentName(pane.agent), pane.cwd, pane.title ?? '', summary.title].some((text) => text.toLowerCase().includes(needle))))
    .map((terminal): TerminalListItem<S> => ({ kind: 'terminal', summary, terminal, first: true, last: true, standalone: true })));
  if (terminals.length === 0) return [...rows];
  const groupOf = (status: AgentStatus): ChatGroupId =>
    status === 'blocked' ? 'needs-you' : status === 'working' ? 'doing' : 'idle';
  const out = [...rows];
  for (const terminal of terminals) {
    const id = groupOf(terminal.terminal.pane.agentStatus);
    const at = out.findIndex((row) => row.kind === 'group' && row.id === id);
    if (at === -1) {
      // No chat put the group there: place it where the Agents view orders it.
      const position = AGENT_GROUPS.indexOf(id);
      const before = out.findIndex((row) => row.kind === 'group' && AGENT_GROUPS.indexOf(row.id) > position);
      const group: ListItemWithTerminals<S> = { kind: 'group', id, title: chatGroupTitle(id), count: 1 };
      out.splice(before === -1 ? out.length : before, 0, group, terminal);
      continue;
    }
    const next = out.findIndex((row, index) => index > at && row.kind === 'group');
    const end = next === -1 ? out.length : next;
    const head = out[at];
    if (head?.kind === 'group') out[at] = { ...head, count: head.count + 1 };
    out.splice(end, 0, terminal);
  }
  return out;
}

/**
 * What a terminal row opens: its pane, attached by the pane's own terminal id
 * (`''` when herdr sent none, which the screen says needs a newer herdr).
 * Structural, so `features/terminal/navigation.ts`'s `TerminalRouteParams`
 * (the same fields) takes it.
 */
export interface TerminalRowParams {
  connectionId: string;
  paneId: string;
  kind: TerminalPaneKind;
  terminalId: string;
  title: string;
}

export function terminalRowParams(connectionId: string, terminal: TerminalPane): TerminalRowParams {
  return {
    connectionId,
    paneId: terminal.paneId,
    kind: paneKind(terminal.pane.agent),
    terminalId: terminal.pane.terminalId ?? '',
    title: terminalContext(terminal.pane, terminal.processName),
  };
}
