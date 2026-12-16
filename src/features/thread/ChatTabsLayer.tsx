import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RemoteFileView } from '@/features/files/RemoteFileView';
import { ShellPane } from '@/features/thread/ShellPane';
import type { TerminalPhase } from '@/features/terminal/status';
import { tabKey, tabTestId, type TerminalTab } from '@/lib/shellTabs';
import { useChatTabs, type ChatTabsEntry } from '@/state/chatTabs';
import { useConnectionFor } from '@/state/connections';

/**
 * Every chat's open tabs, mounted once above the chat screen so switching
 * chats never unmounts them.
 *
 * A pane is laid out nowhere (`display: none`) unless its chat is the one on
 * screen (`shownKey`) and its tab is active: the PTY behind a hidden terminal
 * keeps running, and coming back is the same shell with its scrollback. A
 * strip restored from SQLite stays unmounted (`entry.mounted` false) until its
 * chat is opened and its session confirmed, so the launch opens nothing.
 */
export function ChatTabsLayer({ shownKey, top }: {
  /** The open chat's tab-strip key, or null when no chat's tabs should show. */
  shownKey: string | null;
  /** The open chat's measured header height, which its tab content starts under. */
  top: number;
}) {
  const entries = useChatTabs((state) => state.entries);
  const { bottom } = useSafeAreaInsets();
  return (
    <View testID="chat-tabs-layer" pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {Object.entries(entries).flatMap(([key, entry]) => entry.mounted
        ? entry.tabs.map((tab) => (
          <ChatTabsPane
            key={`${key}\n${tabKey(tab)}`}
            entry={entry}
            tab={tab}
            visible={key === shownKey && entry.active === tabKey(tab)}
            top={top}
            bottom={bottom}
          />
        ))
        : [])}
    </View>
  );
}

function ChatTabsPane({ entry, tab, visible, top, bottom }: {
  entry: ChatTabsEntry;
  tab: TerminalTab;
  visible: boolean;
  top: number;
  bottom: number;
}) {
  const connection = useConnectionFor(entry.connectionId);
  const reportPhase = useChatTabs((state) => state.reportPhase);
  const onPhase = useCallback((key: string, phase: TerminalPhase['kind']) => {
    reportPhase(entry.connectionId, entry.chat, key, phase);
  }, [reportPhase, entry.connectionId, entry.chat]);
  if (connection === null) return null;
  return (
    <View
      testID={tabTestId(tab, 'pane')}
      pointerEvents={visible ? 'auto' : 'none'}
      // VoiceOver reads the tab, not the chat laid out behind it.
      accessibilityViewIsModal={visible}
      style={[StyleSheet.absoluteFill, { display: visible ? 'flex' : 'none' }]}>
      {tab.kind === 'file' ? (
        // A file needs no keyboard: it keeps its fetched copy while hidden, so
        // switching back is instantaneous.
        <RemoteFileView connection={connection} path={tab.path} top={top} bottom={bottom} />
      ) : (
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={0} automaticOffset style={{ flex: 1, width: '100%' }}>
          <ShellPane tab={tab} connection={connection} active={visible} top={top} bottom={bottom} onPhase={onPhase} />
        </KeyboardAvoidingView>
      )}
    </View>
  );
}
