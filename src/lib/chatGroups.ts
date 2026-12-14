import { agentName, type AgentStatus } from "./herdr/models";
import { DOING_GRACE_MS } from "./doing";
import type { HostRef } from "./listedChat";
import type { ChatSummary, PaneSummary } from "./chatSummaries";

export { DOING_GRACE_MS } from "./doing";

/**
 * The chat list's groups, its Working and Recently sections, and what a row is
 * called — shared by the phone and the desktop app.
 *
 * Kept in `src/lib` because both list a conversation the same way: Spaces
 * groups workspaces (with their agents), Agents groups one row per agent.
 * Working holds the working ones, then the ones that finished within the
 * Doing window; Recently holds the rest that have something to preview, up to
 * `recentLimit`. A conversation is never in both. The structural types here
 * are the fields these sections read, not either app's own row shape.
 */

export const CHAT_GROUPS = [
  { id: "pinned", title: "Pinned" },
  { id: "needs-you", title: "Needs you" },
  { id: "working", title: "Working" },
  { id: "idle", title: "Idle" },
] as const;

/** What the list searches: a workspace card and an agent row both have these. */
export interface Searchable {
  title: string;
  workspaceId: string;
  host?: { label: string } | null;
  agents: readonly {
    agent: string | null;
    cwd: string;
    title?: string | null;
    name?: string | null;
  }[];
}

export type ActivityGroupId = "doing" | "recently";
export type ChatGroupId = (typeof CHAT_GROUPS)[number]["id"] | ActivityGroupId;

/** A group's heading, including the two that only `groupChatActivity` makes. */
export function chatGroupTitle(id: ChatGroupId): string {
  if (id === "doing") return "Working";
  if (id === "recently") return "Recently";
  return CHAT_GROUPS.find((group) => group.id === id)?.title ?? id;
}

export type ChatListItem<S extends ChatSummary = ChatSummary> =
  | { kind: "group"; id: ChatGroupId; title: string; count: number }
  | { kind: "chat"; summary: S; activityGroup?: ActivityGroupId }
  /** One agent of a workspace whose card is a space (`spaceCardMode`), listed under it. */
  | {
      kind: "pane";
      summary: S;
      pane: S["panes"][number];
      /**
       * Where this row sits among the agents listed under its workspace, which
       * a search can make fewer than the workspace holds. The row's rail joins
       * the workspace card above the first and stops at the last.
       */
      first: boolean;
      last: boolean;
    }
  /**
   * Where a tab's rows start under a space card whose listed rows sit in two
   * or more tabs (`withTerminalRows`): a hairline between it and the tab
   * before, and the tab's label above its rows when the person named it.
   * The first tab's has no line, and is only there when it has a label.
   */
  | {
      kind: "tab";
      summary: S;
      tabId: string;
      /** `tabHeading`: null for a tab herdr only numbered. */
      label: string | null;
      first: boolean;
    };

/**
 * What a workspace's card in Spaces stands for.
 *
 * `chat`: the workspace holds one conversational agent and nothing else, so
 * the card is that agent's chat, titled by its session, and opens it.
 * `space`: anything more (two agents, or an agent beside a shell, or only
 * shells): the card is the workspace, titled by its label with its stats
 * under it, and it opens the workspace's layout; each agent is a row of its
 * own under it, then each other pane's terminal row. A one-agent workspace
 * with a shell used to be the agent's card with the terminal row hanging off
 * it, which read as if the terminal belonged to the agent.
 *
 * A workspace whose one agent herdr could not restore (no pane, a
 * `restoreError`, nothing else in it) is still that agent's chat: its card
 * says "Couldn't restore" and opens the conversation, as it always did. As a
 * space it would be titled by the workspace with "no agent" and open a layout
 * with nothing to tap, and the conversation could not be reached from Spaces.
 */
export type SpaceCardMode = "chat" | "space";

export function spaceCardMode(
  summary: Pick<ChatSummary, "panes" | "shellPanes" | "restoreError">,
): SpaceCardMode {
  if (summary.shellPanes.length > 0) return "space";
  if (summary.panes.length === 1) return "chat";
  return summary.panes.length === 0 && summary.restoreError !== null ? "chat" : "space";
}

/**
 * The agents of a workspace that get rows of their own: every one of them
 * under a space card, none under a chat card, whose one agent is the card.
 */
export function paneChats<S extends ChatSummary>(summary: S): readonly S["panes"][number][] {
  return spaceCardMode(summary) === "space" ? summary.panes : [];
}

type SearchableChat = ChatSummary & { host?: HostRef | null };

/**
 * Pinned chats first, in the order they were pinned, then by live state,
 * keeping the host's order within each group (chats without an agent too),
 * except Idle, where the chat that finished last comes first.
 *
 * A pinned chat stays in Pinned whatever it is doing: its row already says
 * when it needs you, and a pin that jumped away the moment the agent asked
 * something would not be a pin.
 *
 * A chat on another host is grouped like any other, and found by its host's
 * name too. `keyOf` names a row: the workspace id on one host, `rowKey` once a
 * list holds several, whose workspace ids repeat each other's.
 */
export function groupChats<S extends SearchableChat>(
  summaries: readonly S[],
  query: string,
  /** When each pinned chat was pinned, by `keyOf`. */
  pinned: ReadonlyMap<string, number> = new Map(),
  keyOf: (summary: S) => string = (summary) => summary.workspaceId,
): ChatListItem<S>[] {
  const found = chatSearch(query);
  // A chat is found by the title its row shows, the session's, as well.
  const paneMatches = (pane: PaneSummary) =>
    found([
      `${agentWords(pane.agent.agent)} ${pane.agent.cwd}`,
      pane.sessionTitle ?? "",
      pane.agentName ?? "",
    ]);
  /** The pane rows to list under a chat: all of them when the workspace itself matched. */
  const panesOf = new Map<string, readonly S["panes"][number][]>();
  const matches = summaries.filter((chat) => {
    const panes = paneChats(chat);
    if (chatMatches(chat, found)) {
      // A folder or provider shared by only some of the agents names those.
      // A search for the workspace's own name lists every agent in it.
      // So does a search for the host it is on.
      const named = found(chatSearchFields(chat)) ? [] : panes.filter(paneMatches);
      panesOf.set(keyOf(chat), named.length > 0 ? named : panes);
      return true;
    }
    return false;
  });
  const groupOf = (chat: S): ChatGroupId =>
    pinned.has(keyOf(chat))
      ? "pinned"
      : chat.status === "blocked"
        ? "needs-you"
        : chat.status === "working"
          ? "working"
          : "idle";
  return CHAT_GROUPS.flatMap(({ id, title }): ChatListItem<S>[] => {
    const chats = matches.filter((chat) => groupOf(chat) === id);
    if (id === "pinned")
      chats.sort((a, b) => (pinned.get(keyOf(a)) ?? 0) - (pinned.get(keyOf(b)) ?? 0));
    // The chat that finished last first, by its last message; one with none keeps its place after them.
    if (id === "idle")
      chats.sort((a, b) => (b.preview?.timestamp ?? 0) - (a.preview?.timestamp ?? 0));
    if (chats.length === 0) return [];
    return [
      { kind: "group", id, title, count: chats.length },
      ...chats.flatMap((summary): ChatListItem<S>[] => [
        { kind: "chat", summary },
        ...(panesOf.get(keyOf(summary)) ?? []).map((pane, index, listed): ChatListItem<S> => ({
          kind: "pane",
          summary,
          pane,
          first: index === 0,
          last: index === listed.length - 1,
        })),
      ]),
    ];
  });
}

export type ActivityItem<S> =
  | { kind: "group"; id: ActivityGroupId; title: string; count: number }
  | { kind: "chat"; summary: S; activityGroup: ActivityGroupId };

/** One conversation's fields the activity sections read. */
export interface ActivityConversation extends Searchable {
  status: AgentStatus;
  completedAt?: number | null;
  preview?: { timestamp: number | null } | null;
  sessionSig?: string | null;
  panes: readonly { status?: AgentStatus; agent: { completionSeq: number | null } }[];
}

/** The capped length of Recently when nothing has been picked; the setting is `recentLimit`. */
export const RECENT_CHAT_LIMIT = 20;
const DOING_CHAT_LIMIT = 20;

export function agentWords(kind: string | null): string {
  return kind === null ? "" : `${kind} ${agentName(kind)}`;
}

export function chatSearchFields(chat: Searchable): string[] {
  return [chat.title, chat.workspaceId, chat.host?.label ?? ""];
}

export function chatMatches(
  chat: Searchable,
  found: (fields: readonly string[]) => boolean,
): boolean {
  return (
    found(chatSearchFields(chat)) ||
    chat.agents.some((agent) =>
      found([`${agentWords(agent.agent)} ${agent.cwd} ${agent.title ?? ""} ${agent.name ?? ""}`]),
    )
  );
}

export function chatSearch(query: string): (fields: readonly string[]) => boolean {
  const needle = query.trim().toLowerCase();
  return (fields: readonly string[]) =>
    fields.some((field) => field.toLowerCase().includes(needle));
}

/**
 * The conversations in Working and Recently.
 *
 * Working holds the working ones, then the ones that finished within
 * `doingGraceMs`; Recently holds the rest that have something to preview, up
 * to `recentLimit`. The two are disjoint: a conversation in Working is not
 * listed again under Recently, which it was, so the same chat appeared twice.
 */
export function groupChatActivity<S extends ActivityConversation>(
  conversations: readonly S[],
  query: string,
  now = Date.now(),
  doingGraceMs = DOING_GRACE_MS,
  recentLimit = RECENT_CHAT_LIMIT,
): ActivityItem<S>[] {
  const found = chatSearch(query);
  const matches = conversations
    .filter((chat) => chatMatches(chat, found))
    .map((chat) => {
      // A one-agent row can inherit its workspace's status. These sections use
      // the conversation's own status even when another pane affects the space.
      const status = chat.panes[0]?.status ?? chat.status;
      return status === chat.status ? chat : { ...chat, status };
    });
  const doing = matches
    .filter(
      (chat) =>
        chat.status === "working" ||
        (chat.completedAt != null && now - chat.completedAt < doingGraceMs),
    )
    .sort((a, b) => {
      if (a.status === "working") return b.status === "working" ? 0 : -1;
      if (b.status === "working") return 1;
      return (b.completedAt ?? 0) - (a.completedAt ?? 0);
    })
    .slice(0, DOING_CHAT_LIMIT);
  const inDoing = new Set(doing);
  // Hosts can identify a conversation before its transcript preview arrives.
  // Keep those rows after dated previews, in the order the host reported them.
  const recently = matches
    .filter(
      (chat) =>
        !inDoing.has(chat) &&
        ((chat.preview ?? null) !== null ||
          (chat.sessionSig ?? null) !== null ||
          chat.panes.some(({ agent }) => agent.completionSeq != null)),
    )
    .sort(
      (a, b) =>
        (b.preview?.timestamp ?? Number.MIN_SAFE_INTEGER) -
        (a.preview?.timestamp ?? Number.MIN_SAFE_INTEGER),
    )
    .slice(0, recentLimit);

  const section = (id: ActivityGroupId, title: string, chats: readonly S[]): ActivityItem<S>[] =>
    chats.length === 0
      ? []
      : [
          { kind: "group", id, title, count: chats.length },
          ...chats.map((summary): ActivityItem<S> => ({
            kind: "chat",
            summary,
            activityGroup: id,
          })),
        ];
  return [...section("doing", "Working", doing), ...section("recently", "Recently", recently)];
}
