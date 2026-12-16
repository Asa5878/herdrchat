import { render, within } from '@testing-library/react-native';
import * as Native from 'react-native';
import type { ShellTabsProps } from '../ShellTabs';
import { ThreadHeader } from '../ThreadHeader';

let mockSidebar: number | null = null;

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('@/components/AdaptiveColumns', () => ({
  useSplitSidebar: () => mockSidebar,
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('../../../../modules/herdr-device/src', () => ({ macWindow: null }));
jest.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/theme/tokens').darkPalette, reduceMotion: true }),
}));
jest.mock('@/components/Glass', () => ({
  Glass: jest.requireActual('react-native').View,
  EdgeFade: () => null,
}));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('../ShellTabs', () => {
  const { View, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    NewShellIcon: () => null,
    ShellTabs: () => (
      <View testID="shell-tabs">
        <Text>Chat</Text>
      </View>
    ),
  };
});

const dimensions = jest.mocked(Native.useWindowDimensions);
function windowAt(width: number, sidebar: number | null) {
  mockSidebar = sidebar;
  dimensions.mockReturnValue({ width, height: 1024, scale: 2, fontScale: 1 });
}

const tabs: ShellTabsProps = {
  tabs: [{ key: 'file:/srv/a.md', label: 'a.md', testId: 'file-tab-a-md', kind: 'file', busy: false, failed: false }],
  active: 'chat',
  canAdd: true,
  onSelect: jest.fn(),
  onNew: jest.fn(),
  onClose: jest.fn(),
};

const props = {
  heading: '分析 D12502 相关 Git 提交代码',
  parts: ['openidea', 'Codex', 'deepseek-v4.1-flash', 'high effort', 'public'],
  status: 'idle' as const,
  dimmed: false,
  statusText: 'online',
  onStop: jest.fn(),
  onReload: jest.fn(),
  onHeight: jest.fn(),
};

it('puts the status line on the title row on a wide split pane', async () => {
  windowAt(1194, 320);
  const screen = await render(<ThreadHeader {...props} shellTabs={tabs} />);
  const heading = screen.getByTestId('thread-heading-inline');
  expect(heading).toHaveStyle({ flexDirection: 'row' });
  expect(screen.getByTestId('thread-title')).toHaveStyle({ maxWidth: '50%' });
  expect(within(heading).getByTestId('thread-line')).toBeTruthy();
  expect(within(heading).getByTestId('thread-meta')).toBeTruthy();
  // The tabs get their own row under the title, not inside the status line.
  expect(within(heading).queryByTestId('shell-tabs')).toBeNull();
  const tabRow = screen.getByTestId('thread-tabs-row');
  expect(within(tabRow).getByTestId('shell-tabs')).toBeTruthy();
});

it('leaves the stacked header in place when the detail pane is too narrow', async () => {
  // 700pt window minus its 280pt sidebar is a 420pt detail pane: under 480pt.
  windowAt(700, 280);
  const screen = await render(<ThreadHeader {...props} shellTabs={tabs} />);
  expect(screen.queryByTestId('thread-heading-inline')).toBeNull();
  expect(screen.queryByTestId('thread-tabs-row')).toBeNull();
  expect(within(screen.getByTestId('thread-line')).getByTestId('shell-tabs')).toBeTruthy();
});

it('leaves the stacked header on a phone, where there is no split pane', async () => {
  windowAt(1200, null);
  const screen = await render(<ThreadHeader {...props} shellTabs={tabs} />);
  expect(screen.queryByTestId('thread-heading-inline')).toBeNull();
  expect(screen.queryByTestId('thread-tabs-row')).toBeNull();
});

it('drops the tabs row on a wide split pane when the chat has no tabs', async () => {
  windowAt(1194, 320);
  const screen = await render(<ThreadHeader {...props} shellTabs={{ ...tabs, tabs: [] }} />);
  expect(screen.getByTestId('thread-heading-inline')).toBeTruthy();
  expect(screen.queryByTestId('thread-tabs-row')).toBeNull();
});
