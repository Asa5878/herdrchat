import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { TerminalTab } from '@/lib/shellTabs';
import { tabsEntryKey, useChatTabs } from '@/state/chatTabs';
import { ChatTabsLayer } from '../ChatTabsLayer';

const host = { id: 'host-a', name: 'Mac' };

jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('react-native-keyboard-controller', () => jest.requireActual('react-native-keyboard-controller/jest'));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/state/connections', () => ({
  useConnectionFor: (id: string | null) => (id === 'host-a' ? host : null),
}));
// The terminal inside a pane is `ShellPane`'s own; here its wiring is which
// pane is laid out and which chat's strip is active.
jest.mock('@/features/files/RemoteFileView', () => {
  const { Text, View } = jest.requireActual('react-native');
  return {
    RemoteFileView: ({ path, top, bottom }: { path: string; top: number; bottom: number }) => (
      <View testID="remote-file-view"><Text>{`${path} ${top}/${bottom}`}</Text></View>
    ),
  };
});
jest.mock('@/features/thread/ShellPane', () => {
  const { Pressable, Text, View } = jest.requireActual('react-native');
  const { tabKey: keyOf, tabTestId: testIdOf } = jest.requireActual('@/lib/shellTabs');
  return {
    ShellPane: ({ tab, active, top, bottom, onPhase }: {
      tab: TerminalTab;
      active: boolean;
      top: number;
      bottom: number;
      onPhase: (key: string, phase: string) => void;
    }) => (
      <View testID={testIdOf(tab, 'terminal')} accessibilityState={{ selected: active }}>
        <Text>{`${top}/${bottom}`}</Text>
        <Pressable testID={`${testIdOf(tab, 'terminal')}-fail`} onPress={() => onPhase(keyOf(tab), 'failed')} />
      </View>
    ),
  };
});

beforeEach(() => {
  useChatTabs.getState().reset();
});

const paneStyle = (screen: Awaited<ReturnType<typeof render>>, testId: string) =>
  StyleSheet.flatten(screen.getByTestId(testId, { includeHiddenElements: true }).props.style);

it('keeps every chat\'s terminal panes mounted, showing only the open chat\'s active tab', async () => {
  const store = useChatTabs.getState();
  store.addShell('host-a', 'w1', 'sig-a');
  store.openAgent('host-a', 'w2', 'sig-b', { paneId: 'w2:p1', terminalId: 'term_w2_p1', label: 'Claude' });

  const screen = await render(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w1')} top={140} />);
  expect(paneStyle(screen, 'shell-pane-1')).toEqual(expect.objectContaining({ display: 'flex', position: 'absolute' }));
  expect(paneStyle(screen, 'agent-pane-w2-p1')).toEqual(expect.objectContaining({ display: 'none' }));
  expect(screen.getByTestId('shell-terminal-1', { includeHiddenElements: true })).toHaveTextContent('140/34');
  expect(screen.getByTestId('shell-terminal-1')).toHaveProp('accessibilityState', { selected: true });
  expect(screen.getByTestId('agent-terminal-w2-p1', { includeHiddenElements: true })).toHaveProp('accessibilityState', { selected: false });

  // Switching chats hides w1's shell but never unmounts it.
  await screen.rerender(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w2')} top={120} />);
  expect(paneStyle(screen, 'shell-pane-1')).toEqual(expect.objectContaining({ display: 'none' }));
  expect(paneStyle(screen, 'agent-pane-w2-p1')).toEqual(expect.objectContaining({ display: 'flex' }));
  expect(screen.getByTestId('shell-terminal-1', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByTestId('agent-terminal-w2-p1')).toHaveTextContent('120/34');

  // Coming back to w1 shows its shell again, the same mounted pane.
  await screen.rerender(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w1')} top={140} />);
  expect(paneStyle(screen, 'shell-pane-1')).toEqual(expect.objectContaining({ display: 'flex', position: 'absolute' }));
  expect(paneStyle(screen, 'agent-pane-w2-p1')).toEqual(expect.objectContaining({ display: 'none' }));

  // Another detail (a sidebar terminal) or a narrow window hides every pane.
  await screen.rerender(<ChatTabsLayer shownKey={null} top={140} />);
  expect(paneStyle(screen, 'shell-pane-1')).toEqual(expect.objectContaining({ display: 'none' }));
  expect(paneStyle(screen, 'agent-pane-w2-p1')).toEqual(expect.objectContaining({ display: 'none' }));
  await screen.unmount();
});

it('does not mount a restored strip until its chat confirms its session, then hosts it', async () => {
  useChatTabs.getState().hydrate([{
    connectionId: 'host-a', chat: 'w3', sessionSig: 'sig-3', tabs: [{ kind: 'agent', paneId: 'w3:p1', terminalId: 't', label: 'Claude' }], active: 'agent:w3:p1',
  }]);
  const screen = await render(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w3')} top={100} />);
  expect(screen.queryByTestId('agent-pane-w3-p1')).toBeNull();

  useChatTabs.getState().touch('host-a', 'w3', 'sig-3');
  await screen.rerender(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w3')} top={100} />);
  expect(paneStyle(screen, 'agent-pane-w3-p1')).toEqual(expect.objectContaining({ display: 'flex' }));
  await screen.unmount();
});

it('reports each tab\'s phase under its key, so the header can mark that tab', async () => {
  useChatTabs.getState().addShell('host-a', 'w1', 'sig-a');
  const screen = await render(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w1')} top={100} />);
  await fireEvent.press(screen.getByTestId('shell-terminal-1-fail'));
  expect(useChatTabs.getState().entries[tabsEntryKey('host-a', 'w1')]?.phases['shell:1']).toBe('failed');
  await screen.unmount();
});

it('renders nothing while no host connection is available', async () => {
  useChatTabs.getState().addShell('host-gone', 'w1', 'sig-a');
  const screen = await render(<ChatTabsLayer shownKey={tabsEntryKey('host-gone', 'w1')} top={100} />);
  expect(screen.queryByTestId('shell-pane-1')).toBeNull();
  await screen.unmount();
});

// A file a conversation names is a tab like a shell: its fetched copy stays
// while another chat, or the conversation, is on screen.
it('lays out a file tab only while it is the shown tab, and keeps it mounted', async () => {
  const store = useChatTabs.getState();
  store.addShell('host-a', 'w1', 'sig-a');
  store.openFile('host-a', 'w2', 'sig-b', { path: '/home/demo/notes/handoff.md', title: 'handoff.md' });

  const screen = await render(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w1')} top={140} />);
  expect(paneStyle(screen, 'file-pane-handoff-md')).toEqual(expect.objectContaining({ display: 'none' }));

  await screen.rerender(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w2')} top={120} />);
  expect(paneStyle(screen, 'file-pane-handoff-md')).toEqual(expect.objectContaining({ display: 'flex', position: 'absolute' }));
  expect(screen.getByTestId('remote-file-view', { includeHiddenElements: true }))
    .toHaveTextContent('/home/demo/notes/handoff.md 120/34');

  // The chat is the active tab again: the file stays mounted behind it.
  useChatTabs.getState().select('host-a', 'w2', 'chat');
  await screen.rerender(<ChatTabsLayer shownKey={tabsEntryKey('host-a', 'w2')} top={120} />);
  expect(paneStyle(screen, 'file-pane-handoff-md')).toEqual(expect.objectContaining({ display: 'none' }));
});
