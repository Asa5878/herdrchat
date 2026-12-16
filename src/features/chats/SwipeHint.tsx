import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useTheme } from '@/theme/ThemeProvider';
import { motion, screenPadding, spacing } from '@/theme/tokens';

/**
 * A one-time nudge that chat rows can be swiped.
 *
 * Shown until the gesture is used once, not for a fixed number of launches: the
 * point is that the reader learns the gesture, and a hint that expires on a
 * timer teaches nothing to someone who was busy the first three times.
 *
 * The chevrons drift left and settle, on a long loop. Enough to read as "this
 * moves", quiet enough to ignore — it sits above a list people open to read, and
 * a hint that keeps pulling the eye is worse than no hint.
 */
export function SwipeHint() {
  const { colors } = useTheme();
  const [drift] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const nudge = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, {
          toValue: -6,
          duration: motion.swipeHint.out,
          delay: motion.swipeHint.rest,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(drift, { toValue: 0, duration: motion.swipeHint.back, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ])
    );
    nudge.start();
    return () => nudge.stop();
  }, [drift]);

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.xs,
        paddingHorizontal: screenPadding,
        paddingVertical: spacing.sm,
      }}>
      <Text variant="caption" color="secondary">
        Swipe a chat either way to pin, mute, rename or close it
      </Text>
      <Animated.View style={{ transform: [{ translateX: drift }] }}>
        <Icon
          name="chevron.left"
          size={11}
          tintColor={colors.tertiaryLabel}
          fallback={
            <Text variant="caption2" color="tertiary">
              ‹
            </Text>
          }
        />
      </Animated.View>
    </View>
  );
}
