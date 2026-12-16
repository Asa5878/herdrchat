import { fireEvent, render } from '@testing-library/react-native';
import { View as MockView, type ViewProps } from 'react-native';

import type { TerminalPaneRef } from '@/features/terminal/target';
import type { TerminalPhase } from '@/features/terminal/status';
import { ShellPane } from '../ShellPane';

let mockPhase: TerminalPhase = { kind: 'open' };
const mockReconnect = jest.fn();
const mockTakeOver = jest.fn();
const mockPanes: TerminalPaneRef[] = [];
const mockHandle = { focus: jest.fn(async () => undefined), blur: jest.fn(async () => undefined), paste: jest.fn(async () => undefined), clearScrollback: jest.fn(async () => undefined) };

jest.mock('@/features/terminal/useTerminalShell', () => ({
  useTerminalShell: (options: { pane: TerminalPaneRef }) => {
    mockPanes.push(options.pane);
    return {
      phase: mockPhase,
      shellId: 'sh-1',
      onSizeChange: jest.fn(),
      reconnect: mockReconnect,
      takeOver: mockTakeOver,
      send: jest.fn(),
    };
  },
}));
jest.mock('@/features/terminal/AccessoryBar', () => ({ AccessoryBar: () => null }));
jest.mock('@/features/terminal/fontSize', () => ({
  useTerminalFont: (select: (state: { size: number; set: () => void }) => unknown) => select({ size: 14, set: jest.fn() }),
}));
jest.mock('react-native-keyboard-controller', () => jest.requireActual('react-native-keyboard-controller/jest'));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('../../../../modules/herdr-terminal/src', () => {
  const { useEffect, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  function FakeTerminal(props: { ref?: unknown; testID?: string }) {
    useImperativeHandle(props.ref, () => mockHandle);
    useEffect(() => undefined, []);
    return <View testID={props.testID} />;
  }
  return { TerminalView: FakeTerminal, isTerminalAvailable: true };
});
jest.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/theme/tokens').darkPalette, scheme: 'dark', reduceMotion: true }),
}));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: (props: ViewProps) => <MockView {...props} />,
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

const connection = { id: 'demo', name: 'Demo', host: 'demo', port: 22, username: 'd', authKind: 'password' as const, herdrPath: 'herdr', sessionName: '' };

beforeEach(() => {
  jest.clearAllMocks();
  mockPanes.length = 0;
  mockPhase = { kind: 'open' };
});

it('runs a login shell for a shell tab and attaches privately to an agent pane for an agent tab', async () => {
  const onPhase = jest.fn();
  const screen = await render(
    <ShellPane tab={{ kind: 'shell', id: 1 }} connection={connection} active top={100} bottom={34} onPhase={onPhase} />
  );
  expect(mockPanes.at(-1)).toEqual({ paneId: '', kind: 'login', terminalId: null });
  expect(screen.getByTestId('shell-terminal-1')).toBeOnTheScreen();
  expect(onPhase).toHaveBeenCalledWith('shell:1', 'open');
  await screen.unmount();

  await render(
    <ShellPane tab={{ kind: 'agent', paneId: 'w6:p1', terminalId: 'term_w6_p1', label: 'Claude' }} connection={connection} active={false} top={100} bottom={34} onPhase={onPhase} />
  );
  expect(mockPanes.at(-1)).toEqual({ paneId: 'w6:p1', kind: 'agent', terminalId: 'term_w6_p1' });
});

it('offers Reconnect and Take over (the person\'s choice) on an agent tab whose attach another client holds', async () => {
  mockPhase = { kind: 'closed', reason: 'exited', exitCode: 1, message: null };
  const screen = await render(
    <ShellPane tab={{ kind: 'agent', paneId: 'w6:p1', terminalId: 'term_w6_p1', label: 'Claude' }} connection={connection} active top={100} bottom={34} onPhase={jest.fn()} />
  );
  expect(screen.getByTestId('agent-message-w6-p1')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('agent-takeover-w6-p1'));
  expect(mockTakeOver).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('agent-reconnect-w6-p1'));
  expect(mockReconnect).toHaveBeenCalledTimes(1);
});
