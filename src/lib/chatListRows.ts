import type { ListMode } from './listModes';
import { DOING_GRACE_MS } from './doing';
import { withAgentTerminals, withTerminalRows, type ListItemWithTerminals } from './terminal/listRows';
import { agentRowKey, agentRows, type AgentRow } from './agentRows';
import {
  groupChatActivity,
  groupChats,
  chatGroupTitle,
  RECENT_CHAT_LIMIT,
  type ChatGroupId,
  type ChatListItem,
} from './chatGroups';
import { rowKey, type ListedChat } from './listedChat';

/**
 * The chats list's rows in either view. Both are grouped by the one function,
 * so pins, search and the attention order cannot drift apart between them.
 * Shared by the phone and the desktop app.
 *
 * Spaces hangs each workspace's panes that are not chats (a shell, a build)
 * under its card, after its agents, and they open the pane's terminal.
 * Agents lists agents: a shell is not one, and its row would sit under no
 * card (an agent row carries no `shellPanes`, see `agentRows`). An agent the
 * app has no reader for is one, so it is listed there as a terminal row of its
 * own. Where no terminal can open (`terminalAvailable`, Android) only those
 * agents keep a terminal row: a shell's would lead nowhere.
 *
 * Agents also leads with Doing and Recently (`groupChatActivity`), a row per
 * conversation rather than the workspace card Spaces draws. Doing took
 * Working's place there, since it already holds the working conversations;
 * Idle still follows.
 */
export function chatListRows(
  mode: ListMode,
  summaries: readonly ListedChat[],
  query: string,
  pinnedAt: ReadonlyMap<string, number>,
  terminalAvailable: boolean,
  now = Date.now(),
  doingGraceMs = DOING_GRACE_MS,
  recentLimit = RECENT_CHAT_LIMIT
): ListItemWithTerminals<ListedChat>[] {
  const conversations = agentRows(summaries);
  if (mode === 'agents') {
    const grouped = groupChats(conversations, query, pinnedAt, agentRowKey);
    // A working agent would otherwise be a row of its own twice: Doing lists
    // it already. Idle is last, so its rows run to the end.
    const rows: ChatListItem<AgentRow>[] = [];
    let group: ChatGroupId | null = null;
    for (const row of grouped) {
      if (row.kind === 'group') group = row.id;
      if (group !== 'working') rows.push(row);
    }
    const activity = groupChatActivity(conversations, query, now, doingGraceMs, recentLimit);
    // Recently (and Doing) already list these conversations; Idle keeps only
    // what neither did, and is left out when nothing remains.
    const listed = new Set(activity.flatMap((row) => row.kind === 'chat' ? [agentRowKey(row.summary)] : []));
    const idle = rows.findIndex((row) => row.kind === 'group' && row.id === 'idle');
    if (idle !== -1) {
      const kept = rows.slice(idle + 1).filter((row) =>
        row.kind !== 'chat' || !listed.has(agentRowKey(row.summary)));
      const count = kept.filter((row) => row.kind === 'chat').length;
      const head = rows[idle];
      if (count === 0) {
        rows.length = idle;
      } else {
        const groupHead: Extract<ChatListItem<AgentRow>, { kind: 'group' }> = head?.kind === 'group'
          ? head
          : { kind: 'group', id: 'idle', title: chatGroupTitle('idle'), count: 0 };
        rows.splice(idle, rows.length - idle, { ...groupHead, count }, ...kept);
      }
    }
    const idleAt = rows.findIndex((row) => row.kind === 'group' && row.id === 'idle');
    rows.splice(idleAt === -1 ? rows.length : idleAt, 0, ...activity);
    return withAgentTerminals(rows, summaries, query);
  }

  return withTerminalRows(groupChats(summaries, query, pinnedAt, rowKey), terminalAvailable);
}
