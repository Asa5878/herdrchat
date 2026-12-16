import { fireEvent, render } from '@testing-library/react-native';
import type { EffectCallback } from 'react';
import { ThreadHeader } from '../ThreadHeader';

const mockTitle = jest.fn();
jest.mock('../../../../modules/herdr-device/src', () => ({
  macWindow: { setWindowTitle: (title: string | null) => mockTitle(title) },
  deviceModelId: () => null,
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: EffectCallback) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/theme/tokens').darkPalette, reduceMotion: true }),
}));
jest.mock('@/components/Glass', () => ({ Glass: jest.requireActual('react-native').View }));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));

it('uses the Mac window for the current title and keeps status and actions in the top row', async () => {
  const onTerminal = jest.fn();
  const onStop = jest.fn();
  const props = { parts: ['notes', 'Claude'], dimmed: false, onTerminal, onStop, onReload: jest.fn(), onHeight: jest.fn() };
  const screen = await render(<ThreadHeader {...props} heading="Release notes" status="working" statusText="working" />);
  expect(mockTitle).toHaveBeenLastCalledWith('Release notes');
  expect(screen.queryByTestId('thread-title')).toBeNull();
  expect(screen.getByTestId('thread-header-safe-area').props.edges.top).toBe('off');
  expect(screen.getByTestId('thread-header').props.style).not.toHaveProperty('paddingBottom');
  expect(screen.getByTestId('thread-meta')).toHaveTextContent('notes · Claude');
  expect(screen.getByTestId('thread-status')).toHaveTextContent('· working');
  await fireEvent.press(screen.getByTestId('thread-terminal'));
  expect(onTerminal).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('thread-stop'));
  expect(onStop).toHaveBeenCalledWith(false);
  await screen.rerender(<ThreadHeader {...props} heading="Next chat" status="idle" statusText="online" />);
  expect(mockTitle).toHaveBeenLastCalledWith('Next chat');
  expect(screen.getByTestId('thread-reload')).toBeTruthy();
  await screen.unmount();
  expect(mockTitle).toHaveBeenLastCalledWith(null);
});
