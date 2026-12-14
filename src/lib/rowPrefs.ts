import type { PrefRef } from './chatPrefs';
import { agentPrefRow } from './agentRows';
import { paneChats } from './chatGroups';
import { rowKey, type ListedChat } from './listedChat';

/**
 * What a pin or mute is made on: a row's connection, its session, and the
 * chat it names, the workspace's unless `chatKey` says otherwise. `inherits`
 * lists the prefs that also pin or mute it, after its own (`agentPrefRow`).
 */
export type PrefRow = Pick<ListedChat, 'connectionId' | 'workspaceId' | 'sessionSig'> & {
  chatKey?: string;
  inherits?: readonly PrefRef[];
};

/** The key a row's pref is filed under: its `chatKey`, or its workspace's. */
export function prefKey(summary: PrefRow): string {
  return summary.chatKey ?? summary.workspaceId;
}

/** Every pref that can pin or mute a row, its own first. */
export function refsOf(summary: PrefRow): PrefRef[] {
  return [{ key: prefKey(summary), sessionSig: summary.sessionSig }, ...(summary.inherits ?? [])];
}

export function pinOrder(summaries: readonly ListedChat[], pinOf: (row: PrefRow) => number | null) {
  const order = new Map<string, number>();
  const file = (summary: PrefRow) => {
    const at = pinOf(summary);
    if (at !== null) order.set(rowKey({ connectionId: summary.connectionId, workspaceId: prefKey(summary) }), at);
  };
  for (const summary of summaries) {
    file(summary);
    // Each agent of a workspace that runs several, as its row in the
    // Agents view is filed.
    for (const pane of paneChats(summary)) file(agentPrefRow(summary, pane));
  }
  return order;
}
