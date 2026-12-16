import { useCallback, useEffect } from 'react';

import { isTerminalAvailable } from '../../../modules/herdr-terminal/src';
import { useSplitLayout } from '@/components/AdaptiveColumns';
import type { ShellTabModel, ShellTabsProps } from '@/features/thread/ShellTabs';
import { remoteFileTitle } from '@/lib/pathLinks';
import { CHAT_TAB, canAddShell, tabKey, tabLabel, tabTestId, type TerminalTab } from '@/lib/shellTabs';
import {
  tabsEntryKey,
  useChatTabs as useChatTabsStore,
  type AgentTabInfo,
  type ChatTabsEntry,
} from '@/state/chatTabs';
import type { ServerConnection } from '@/state/connections';

/**
 * The current chat's tabs (login shells, agent terminals, files opened from
 * the conversation), and which one is on screen.
 *
 * A wide screen is the only place that offers them (a phone opens a terminal
 * as a screen of its own, and a file as a screen of its own). The strip lives
 * in `useChatTabs` rather than in this screen, so switching chats keeps it,
 * and a wide screen's tab layer keeps its panes mounted and running in the
 * background.
 */
export function useChatTabs({ connection, connectionId, chat, sessionSig }: {
  connection: ServerConnection | null;
  connectionId: string;
  /** `chatKey`: the workspace, or workspace/pane for one agent's chat. */
  chat: string;
  /** The chat's session, or null before one is known. */
  sessionSig: string | null;
}) {
  const split = useSplitLayout();
  const available = split && isTerminalAvailable && connection !== null;
  /** Files need the connection only: a view shows or says it cannot. */
  const filesAvailable = split && connection !== null;
  const key = tabsEntryKey(connectionId, chat);
  const entry = useChatTabsStore((state) => state.entries[key]);
  const touch = useChatTabsStore((state) => state.touch);
  const addShell = useChatTabsStore((state) => state.addShell);
  const openAgentAction = useChatTabsStore((state) => state.openAgent);
  const openFileAction = useChatTabsStore((state) => state.openFile);
  const select = useChatTabsStore((state) => state.select);
  const close = useChatTabsStore((state) => state.close);

  const hasEntry = entry !== undefined;
  useEffect(() => {
    // A restored strip mounts once its session is confirmed (or at once when it
    // has no session to confirm); a changed session drops it in the store.
    if (!filesAvailable || !hasEntry) return;
    touch(connectionId, chat, sessionSig);
  }, [filesAvailable, hasEntry, touch, connectionId, chat, sessionSig]);

  const shown: ChatTabsEntry | undefined = entry !== undefined && entry.mounted ? entry : undefined;
  const tabs: readonly TerminalTab[] = shown?.tabs ?? [];
  const active = shown !== undefined && (
    shown.active === CHAT_TAB || tabs.some((tab) => tabKey(tab) === shown.active)
  ) ? shown.active : CHAT_TAB;
  const models: ShellTabModel[] = tabs.map((tab) => {
    const keyOfTab = tabKey(tab);
    const phase = shown?.phases[keyOfTab];
    return {
      key: keyOfTab,
      label: tabLabel(tab),
      testId: tabTestId(tab, 'tab'),
      kind: tab.kind,
      busy: phase === 'opening' || phase === 'waiting',
      failed: phase === 'failed',
    };
  });

  const header: ShellTabsProps | undefined = split && connection !== null ? {
    tabs: models,
    active,
    canAdd: available && canAddShell(tabs),
    onSelect: (next) => select(connectionId, chat, next),
    onNew: () => addShell(connectionId, chat, sessionSig),
    onClose: (tab) => close(connectionId, chat, tab),
  } : undefined;

  const openAgent = useCallback((agent: AgentTabInfo) => {
    openAgentAction(connectionId, chat, sessionSig, agent);
  }, [openAgentAction, connectionId, chat, sessionSig]);

  const openFile = useCallback((path: string, title?: string) => {
    openFileAction(connectionId, chat, sessionSig, { path, title: title ?? remoteFileTitle(path) });
  }, [openFileAction, connectionId, chat, sessionSig]);

  return {
    available,
    filesAvailable,
    tabs,
    active,
    /** A tab other than the chat is on screen: the chat itself is hidden behind it. */
    terminalActive: split && connection !== null && active !== CHAT_TAB,
    header,
    openAgent,
    openFile,
  };
}
