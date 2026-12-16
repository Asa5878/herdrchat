import { render } from '@testing-library/react-native';
import { Animated } from 'react-native';

import { PresenceAvatar } from '../PresenceAvatar';
import { TypingDots, WaitingBar, WorkingIndicator } from '../Activity';
import { SkeletonRows } from '@/features/chats/SkeletonRows';
import { SwipeHint } from '@/features/chats/SwipeHint';

jest.mock('@/theme/ThemeProvider', () => {
  const { avatarPalette, darkPalette } = jest.requireActual('@/theme/tokens');
  return { useTheme: () => ({ colors: darkPalette, avatarPalette, reduceMotion: false }) };
});

// An endless loop driven through JS makes Fabric lay out and mount the tree on
// every frame: one working chat held the app at ~37% CPU. These loops must go
// through the native driver, which moves the layer without a commit. A
// Reanimated loop would leave `Animated.timing` uncalled entirely.
it('hands every looping animation to the native driver', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  await render(
    <>
      <TypingDots />
      <WorkingIndicator writing={false} />
      <WaitingBar />
      <PresenceAvatar colorKey="w1" status="working" />
      <SkeletonRows host={{ name: 'mac-studio', host: '100.64.0.2' }} />
      <SwipeHint />
    </>
  );

  expect(timing.mock.calls.length).toBeGreaterThan(0);
  for (const [, config] of timing.mock.calls) {
    expect(config).toMatchObject({ useNativeDriver: true });
  }
  timing.mockRestore();
});
