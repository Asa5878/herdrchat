import type { ListMode } from '@/lib/listModes';
import { withAgentTerminals, withTerminalRows, type ListItemWithTerminals } from '@/features/terminal/listRows';
import { agentRowKey, agentRows } from './agentRows';
import { groupChatActivity, groupChats } from './chatGroups';
import { rowKey, type ListedChat } from './listedChat';

/**
 * The chats list's rows in either view. Both are grouped by the one function,
 * so pins, search and the attention order cannot drift apart between them.
 *
 * Spaces hangs each workspace's panes that are not chats (a shell, a build)
 * under its card, after its agents, and they open the pane's terminal.
 * Agents lists agents: a shell is not one, and its row would sit under no
 * card (an agent row carries no `shellPanes`, see `agentRows`). An agent the
 * app has no reader for is one, so it is listed there as a terminal row of its
 * own. Where no terminal can open (`terminalAvailable`, Android) only those
 * agents keep a terminal row: a shell's would lead nowhere.
 */
export function chatListRows(
  mode: ListMode,
  summaries: readonly ListedChat[],
  query: string,
  pinnedAt: ReadonlyMap<string, number>,
  terminalAvailable: boolean,
  now = Date.now()
): ListItemWithTerminals<ListedChat>[] {
  const conversations = agentRows(summaries);
  if (mode === 'agents') {
    return withAgentTerminals(groupChats(conversations, query, pinnedAt, agentRowKey), summaries, query);
  }

  const rows = withTerminalRows(groupChats(summaries, query, pinnedAt, rowKey), terminalAvailable);
  const activity = groupChatActivity(conversations, query, now);
  const firstWorkspaceGroup = rows.findIndex((row) => row.kind === 'group' && (row.id === 'working' || row.id === 'idle'));
  rows.splice(firstWorkspaceGroup === -1 ? rows.length : firstWorkspaceGroup, 0, ...activity);
  return rows;
}
