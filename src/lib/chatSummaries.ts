import { titleAgent } from './chatTitle';
import {
  hasSessionReference,
  isConversationalAgent,
  sessionSignature,
  type AgentInfo,
  type AgentStatus,
  type Pane,
  type RestoreError,
  type Tab,
  type TabLayout,
  type Workspace,
} from './herdr/models';
import { terminalPanes, type TerminalPane } from './terminal/rows';

/**
 * What one snapshot says about a chat, and the rows the list draws from it.
 *
 * Pure, so the phone and the desktop app build the same rows: titles,
 * statuses, session identity and the agents of a workspace. Each platform supplies
 * its own snapshot, session-verified previews and persisted activity.
 */

/** A row's last message: the Messages-style snippet and its time. */
export interface ChatPreview {
  text: string;
  timestamp: number | null;
  fromUser: boolean;
}

/**
 * One conversational agent in a workspace: what its own chat row needs.
 *
 * A workspace with two agents used to be one row that named one of them and
 * merged both transcripts, so the second agent was invisible except as
 * unattributed lines in the first one's thread.
 */
export interface PaneSummary {
  paneId: string;
  agent: AgentInfo;
  /**
   * `sessionSignature([agent])`: herdr recycles pane ids too, so this, not the
   * pane id, says which conversation the pane holds. Null until it reports one.
   */
  sessionSig: string | null;
  preview: ChatPreview | null;
  storedTitle?: string | null;
  storedLastMessage?: string | null;
  /** The agent's own status, `blocked` while a menu waits for its keys. */
  status: AgentStatus;
  /** The session's own title, which titles this agent's row and thread (`chatTitle`). */
  sessionTitle: string | null;
  /** The agent's herdr name, the title while the session has none. */
  agentName: string | null;
  /** When this conversation stopped working, for Doing's two-hour grace period. */
  completedAt?: number | null;
  /** The newest activity this phone observed, from a poll or the saved table. */
  activityAt?: number | null;
}

/** One row in the chat list: a workspace, plus the agents running in it. */
export interface ChatSummary {
  workspaceId: string;
  /**
   * The workspace's label on the host: a folder or a slot name, not what the
   * row is titled by when the chat has a session title (`rowTitle`).
   */
  title: string;
  /**
   * The title the workspace chat's one conversational agent gave its session.
   * Null with two or more, whose workspace row stands for all of them and
   * keeps its label; each of their rows has its own (`PaneSummary`).
   */
  sessionTitle: string | null;
  /** That same agent's herdr name, the title while the session has none. */
  agentName: string | null;
  number: number;
  status: AgentStatus;
  agents: AgentInfo[];
  /**
   * The conversational agents (claude, codex, omp), in snapshot order. A
   * workspace with two or more of them lists each as a chat of its own.
   */
  panes: PaneSummary[];
  /**
   * Every pane that is not a chat, in herdr's order: shells, builds, and
   * agents the app cannot converse with. Each is a terminal row under the
   * workspace's card in the Spaces view (`src/lib/terminal/rows.ts`).
   */
  shellPanes: TerminalPane[];
  /**
   * The workspace's tabs, as the snapshot's `tabs` lists them; empty from a
   * herdr that does not send them. What its card's layout view titles each
   * tab by (`spaceLayoutModel`).
   */
  tabs: Tab[];
  /** Each of its tabs' pane geometry, from the snapshot's `layouts`; empty when herdr sent none. */
  layouts: TabLayout[];
  /** The tab its workspace shows, which the layout view marks. */
  activeTabId: string | null;
  /** herdr's own counts for the workspace, shells included: its card's stats. */
  tabCount: number;
  paneCount: number;
  /** The newest of the panes' last messages: what the workspace row shows. */
  preview: ChatPreview | null;
  storedTitle?: string | null;
  storedLastMessage?: string | null;
  /**
   * Which conversation currently occupies this workspace slot. Null until an
   * agent reports a session id. The unread dot needs it: a read marker left by
   * the previous chat in a recycled workspace must not silence this one.
   */
  sessionSig: string | null;
  /**
   * Why herdr could not bring this chat back after a restart, if it couldn't.
   * Without it a failed restore looked like an empty chat (#119).
   */
  restoreError: string | null;
  /** The newest completed turn among this workspace's conversations. */
  completedAt?: number | null;
  /** The newest conversation activity among its panes. */
  activityAt?: number | null;
}

/**
 * A preview cached against the session it belongs to.
 *
 * A chat's identity is its session, not its slot: herdr reuses workspace ids
 * and pane ids. Keyed by slot alone, a preview outlived its chat. A new chat in
 * the same slot showed the old chat's last line until its agent reported a
 * session id (about 48 s), and a slot with no agent kept it until the list
 * remounted (#86). Stored with its session, it is shown only while that
 * session is still the one in the pane.
 *
 * Filed by pane id. Filed by workspace, two agents in one workspace shared one
 * entry, so only one of them could ever have a line.
 */
export interface CachedPreview {
  sessionSig: string;
  preview: ChatPreview;
}

/** What `buildSummaries` reads from an observed activity row (`StoredChatActivity` satisfies it). */
export interface ChatActivityFields {
  completedAt: number | null;
  activityAt: number | null;
  title: string | null;
  lastMessage: string | null;
}

export function buildSummaries(
  workspaces: readonly Workspace[],
  agents: readonly AgentInfo[],
  previews: ReadonlyMap<string, CachedPreview>,
  restoreErrors: readonly RestoreError[] = [],
  allPanes: readonly Pane[] = [],
  processNames: ReadonlyMap<string, string> = new Map(),
  /** The snapshot's tabs and layouts, for each card's layout view; null where herdr sent none. */
  geometry: { tabs: readonly Tab[] | null; layouts: readonly TabLayout[] | null } = {
    tabs: null,
    layouts: null,
  },
  activityByPane: ReadonlyMap<string, ChatActivityFields> = new Map(),
): ChatSummary[] {
  const byWorkspace = groupByWorkspace(agents);

  return [...workspaces]
    .sort((a, b) => a.number - b.number)
    .map((workspace) => {
      const group = byWorkspace.get(workspace.workspaceId) ?? [];
      const sessionSig = sessionSignature(group);
      const panes = group
        .filter(isConversationalAgent)
        .map((agent) => paneSummary(agent, previews, activityByPane.get(agent.paneId)));
      // herdr calls an agent idle while a menu waits for its keys (Claude's
      // folder-trust question on a first start), so the row would never
      // say the chat needs you.
      const herdrStatus =
        workspace.agentStatus !== 'working' && group.some((agent) => agent.inputPending)
          ? 'blocked'
          : workspace.agentStatus;
      const titled = titleAgent(group);
      return {
        workspaceId: workspace.workspaceId,
        title: workspace.label,
        sessionTitle: titled?.title ?? null,
        agentName: titled?.name ?? null,
        number: workspace.number,
        status: panes.length >= 2 ? groupStatus(panes, herdrStatus) : herdrStatus,
        agents: group,
        panes,
        shellPanes: terminalPanes(allPanes, workspace.workspaceId, processNames),
        tabs: (geometry.tabs ?? []).filter((tab) => tab.workspaceId === workspace.workspaceId),
        layouts: (geometry.layouts ?? []).filter((layout) => layout.workspaceId === workspace.workspaceId),
        activeTabId: workspace.activeTabId,
        tabCount: workspace.tabCount,
        paneCount: workspace.paneCount,
        preview: sessionSig === null ? null : newestPreview(electionOrder(panes)),
        storedTitle: panes.length === 1 ? panes[0]?.storedTitle ?? null : null,
        storedLastMessage: panes.length === 1 ? panes[0]?.storedLastMessage ?? null : null,
        sessionSig,
        restoreError:
          restoreErrors.find((error) => error.workspaceId === workspace.workspaceId)?.message ?? null,
        completedAt: newestCompletion(panes),
        activityAt: newestActivity(panes),
      };
    });
}

function paneSummary(
  agent: AgentInfo,
  previews: ReadonlyMap<string, CachedPreview>,
  activity: ChatActivityFields | undefined,
): PaneSummary {
  const sessionSig = sessionSignature([agent]);
  const cached = previews.get(agent.paneId);
  return {
    paneId: agent.paneId,
    agent,
    sessionSig,
    preview:
      cached !== undefined && sessionSig !== null && cached.sessionSig === sessionSig
        ? cached.preview
        : null,
    status: agent.agentStatus !== 'working' && agent.inputPending ? 'blocked' : agent.agentStatus,
    sessionTitle: agent.title,
    agentName: agent.name,
    completedAt: activity?.completedAt ?? null,
    activityAt: activity?.activityAt ?? null,
    storedTitle: activity?.title ?? null,
    storedLastMessage: activity?.lastMessage ?? null,
  };
}

function newestCompletion(panes: readonly PaneSummary[]): number | null {
  return panes.reduce<number | null>(
    (newest, pane) =>
      pane.completedAt == null ? newest : Math.max(newest ?? pane.completedAt, pane.completedAt),
    null,
  );
}

function newestActivity(panes: readonly PaneSummary[]): number | null {
  return panes.reduce<number | null>(
    (newest, pane) =>
      pane.activityAt == null ? newest : Math.max(newest ?? pane.activityAt, pane.activityAt),
    null,
  );
}

/**
 * A workspace row over several agents says the most urgent thing any of them
 * is doing: one agent waiting on you is not hidden behind another one working.
 * herdr's own workspace status already says so when it can; this also covers a
 * menu herdr reports as idle on one pane while another works.
 */
function groupStatus(panes: readonly PaneSummary[], herdrStatus: AgentStatus): AgentStatus {
  if (herdrStatus === 'blocked' || panes.some((pane) => pane.status === 'blocked')) return 'blocked';
  if (herdrStatus === 'working' || panes.some((pane) => pane.status === 'working')) return 'working';
  return herdrStatus;
}

/** The pane the workspace chat answers from: focused with a session, else the first with one. */
function electionOrder(panes: readonly PaneSummary[]): PaneSummary[] {
  return [...panes].sort((a, b) => rank(a) - rank(b));
}

function rank(pane: PaneSummary): number {
  if (!hasSessionReference(pane.agent)) return 2;
  return pane.agent.focused ? 0 : 1;
}

/**
 * The workspace row's line. With one agent it is that agent's line, as it
 * always was; with several it is whichever spoke last, so the row reads like
 * the group's latest news. A line without a time loses to one with a time, and
 * ties keep election order (focused first).
 */
function newestPreview(panes: readonly PaneSummary[]): ChatPreview | null {
  let newest: ChatPreview | null = null;
  for (const pane of panes) {
    if (pane.preview === null) continue;
    if (newest === null || (pane.preview.timestamp ?? -Infinity) > (newest.timestamp ?? -Infinity))
      newest = pane.preview;
  }
  return newest;
}

function groupByWorkspace(agents: readonly AgentInfo[]): Map<string, AgentInfo[]> {
  const byWorkspace = new Map<string, AgentInfo[]>();
  for (const agent of agents) {
    const list = byWorkspace.get(agent.workspaceId) ?? [];
    list.push(agent);
    byWorkspace.set(agent.workspaceId, list);
  }
  return byWorkspace;
}
