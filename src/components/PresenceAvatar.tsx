import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { Text } from './Text';
import { useTheme } from '@/theme/ThemeProvider';
import { avatarColor, avatarGlyph, motion } from '@/theme/tokens';
import type { AgentStatus } from '@/lib/herdr/models';

/**
 * The app's signature element: a workspace avatar wrapped in a thin ring that
 * BREATHES while the agent is working and holds steady orange when it is waiting
 * on you. A terminal cursor's blink, translated to iOS.
 *
 * Idle workspaces get no ring at all, so attention goes exactly where it should
 * — a list where every row glows is a list with no signal in it.
 */
export function PresenceAvatar({
  colorKey,
  status,
  size = 52,
}: {
  /**
   * Stable key for the colour and the glyph, so a rename doesn't reshuffle the
   * list. The avatar takes no title: it is deliberately not a label, and the row
   * around it already carries the workspace name for screen readers.
   */
  colorKey: string;
  status: AgentStatus;
  size?: number;
}) {
  const { colors, reduceMotion, avatarPalette } = useTheme();
  const [pulse] = useState(() => new Animated.Value(1));

  const ring =
    status === 'working'
      ? colors.tint
      : status === 'blocked'
        ? colors.attention
        : status === 'done'
          ? colors.tintMuted
          : null;

  const isWorking = status === 'working';

  useEffect(() => {
    if (!isWorking || reduceMotion) {
      pulse.stopAnimation();
      pulse.setValue(1);
      return;
    }
    // The native driver animates the layer itself — a working agent can be on
    // screen for minutes, and a driven-every-frame style would make Fabric
    // commit the tree the whole time.
    const breathing = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: motion.presencePulse, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: motion.presencePulse, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    breathing.start();
    return () => breathing.stop();
  }, [isWorking, reduceMotion, pulse]);

  const ringStyle = { opacity: pulse };

  const outer = size + 8;

  return (
    <View style={{ width: outer, height: outer, alignItems: 'center', justifyContent: 'center' }}>
      {ring !== null && (
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: outer / 2,
              borderWidth: 2,
              borderColor: ring,
            },
            isWorking && ringStyle,
          ]}
        />
      )}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: avatarColor(colorKey, avatarPalette),
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {/* Slightly smaller than initials were, and with the line height freed:
            an emoji's own glyph box already carries padding, so matching the
            letter sizing pushed it off centre.

            THE ONE PLACE `allowFontScaling` IS OFF, and it is not an oversight.
            This glyph is sized from the avatar's own diameter, not from the type
            scale — it is a picture drawn with a font, the way an icon is. Left
            scaling, the emoji grew with the reader's text setting while the
            circle around it stayed 52pt, and at the accessibility sizes it
            simply overflowed its own avatar. Nothing here is text to be read:
            the row's accessibility label carries the meaning, which is why this
            is hidden from the accessibility tree two lines up. */}
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no"
          allowFontScaling={false}
          style={{ fontSize: size * 0.44, lineHeight: size * 0.58 }}>
          {avatarGlyph(colorKey)}
        </Text>
      </View>
    </View>
  );
}
