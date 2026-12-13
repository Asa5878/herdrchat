import { render } from '@testing-library/react-native';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import TabsLayout from '../../../../app/(tabs)/_layout';
import { useSidebarTabs } from '../SidebarTabs';

jest.mock('../SidebarTabs', () => ({ useSidebarTabs: jest.fn() }));
jest.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('expo-router/unstable-native-tabs', () => ({
  NativeTabs: Object.assign(({ children }: { children: ReactNode }) => children, {
    Trigger: Object.assign(jest.fn(() => null), { Icon: () => null, Label: () => null, Badge: () => null }),
  }),
}));

const originalOS = Object.getOwnPropertyDescriptor(Platform, 'OS');
afterEach(() => {
  if (originalOS) Object.defineProperty(Platform, 'OS', originalOS);
  jest.clearAllMocks();
});

it.each([
  ['android', true, true],
  ['android', false, false],
  ['ios', true, false],
] as const)('only split Android tabs own the bottom inset (%s, sidebar: %s)', async (os, sidebar, edgeToEdge) => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  jest.mocked(useSidebarTabs).mockReturnValue(sidebar);
  await render(<TabsLayout />);
  for (const name of ['index', 'computers']) {
    expect(NativeTabs.Trigger).toHaveBeenCalledWith(
      expect.objectContaining({ name, disableAutomaticContentInsets: edgeToEdge }), undefined
    );
  }
});
