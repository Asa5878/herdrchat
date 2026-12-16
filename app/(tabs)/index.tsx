import { useState } from 'react';

import { AdaptiveColumns, useSplitLayout } from '@/components/AdaptiveColumns';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import ChatsList from '@/features/chats/ChatsList';
import { useShownDetail } from '@/features/chats/useShownDetail';
import { SidebarTabs } from '@/features/root/SidebarTabs';
import { usePendingPaneOpen } from '@/features/spaces/usePendingPaneOpen';
import { ChatTabsLayer } from '@/features/thread/ChatTabsLayer';
import { terminalBackControl } from '@/features/terminal/backControl';
import TerminalScreen from '@/features/terminal/TerminalScreen';
import ThreadScreen from '@/features/thread/ThreadScreen';
import { chatKey } from '@/lib/chatKey';
import { useWelcomeGate } from '@/features/welcome/useWelcomeGate';
import { tabsEntryKey } from '@/state/chatTabs';
import { chatOf, terminalOf, useChatSelection } from '@/state/chatSelection';

/**
 * The app's root: the chats, and on iPad or an iPhone Duo the open detail
 * beside them, a conversation or a pane's terminal; in their place when the
 * window is narrow or the Duo is folded.
 *
 * The first tab, beside Computers. Hosts and Settings are presented
 * above it from its header, and it is the screen the app opens on, which is
 * why the welcome gate runs here.
 */
export default function ChatsScreen() {
  useWelcomeGate();
  // A pane picked in the phone's layout sheet, opened on this screen's next focus.
  usePendingPaneOpen();
  const wide = useSplitLayout();
  const select = useChatSelection((state) => state.select);
  const shown = useShownDetail();
  const chat = chatOf(shown);
  const terminal = terminalOf(shown);
  const selected = chat?.workspaceId;
  /** The open chat's measured header height, which its terminal tabs start under. */
  const [headerHeight, setHeaderHeight] = useState(0);
  /**
   * The chat whose terminal tabs may show: only on a wide screen with a chat
   * in the detail. Another detail, or a narrow window, hides the layer's panes
   * but keeps them mounted.
   */
  const shownTabsKey = wide && chat !== null
    ? tabsEntryKey(chat.connectionId, chatKey({ workspaceId: chat.workspaceId, paneId: chat.paneId }))
    : null;
  return (
    <AdaptiveColumns sidebar={
      <>
        <ChatsList
          selectedWorkspaceId={selected}
          selectedConnectionId={chat?.connectionId}
          selectedTerminal={terminal === null ? undefined : { connectionId: terminal.connectionId, paneId: terminal.paneId }}
        />
        <SidebarTabs active="Chats" />
      </>
    }>
      {/* Every chat's open terminal tabs, mounted here so switching chats
          keeps them running; behind the thread screen, which is transparent
          and shows only its header when a terminal tab is on screen. */}
      <ChatTabsLayer shownKey={shownTabsKey} top={headerHeight} />
      {chat !== null ? (
        // Keyed by pane too, so moving between a workspace and one of its
        // agents remounts the thread instead of carrying one's state over.
        <ThreadScreen
          key={`${chat.connectionId}:${chat.workspaceId}:${chat.paneId ?? ''}`}
          connectionId={chat.connectionId}
          workspaceId={chat.workspaceId}
          paneId={chat.paneId}
          listedSig={chat.sig}
          title={chat.title}
          onBack={wide ? undefined : () => select(null)}
          onHeaderHeight={setHeaderHeight}
        />
      ) : terminal !== null ? (
        // Keyed as the phone's route keys it: another pane is another shell,
        // and the old one hangs up as it unmounts. Back is where it came from,
        // the chat whose Terminal opened it or nothing, at any width. Beside
        // the chats it says which: a chat there has no back control at all.
        <TerminalScreen
          key={`terminal:${terminal.connectionId}:${terminal.paneId}:${terminal.terminalId ?? ''}`}
          connectionId={terminal.connectionId}
          paneId={terminal.paneId}
          kind={terminal.paneKind}
          terminalId={terminal.terminalId}
          title={terminal.title}
          back={terminalBackControl(wide, terminal.from)}
          onBack={() => select(terminal.from)}
        />
      ) : wide ? (
        <Screen>
          <EmptyState
            symbol="bubble.left.and.bubble.right"
            title="Select a conversation"
            body="Choose a chat on the left, or start a new one."
          />
        </Screen>
      ) : <ChatsList />}
    </AdaptiveColumns>
  );
}
