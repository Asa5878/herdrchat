import { useRouter } from 'expo-router';
import { Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSplitLayout } from '@/components/AdaptiveColumns';
import { Glass } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { attentionBadge } from '@/lib/attentionBadge';
import { useBadge } from '@/state/badge';
import { useTheme } from '@/theme/ThemeProvider';
import { minTouchTarget, radius, screenPadding, size, spacing } from '@/theme/tokens';

/** The folding iPhone has its own system tab strip, even in two columns. */
export function useSidebarTabs() {
  return useSplitLayout() && (Platform.OS !== 'ios' || Platform.isPad);
}

/** The floating pill's own height: a touch target plus the padding around it. */
const PILL_ROOM = minTouchTarget + spacing.xs * 2;

/** In a sidebar the list ends above the floating tabs, not underneath them. */
export function useTabListPadding() {
  const insets = useSafeAreaInsets();
  return insets.bottom + PILL_ROOM + screenPadding;
}

const tabs = [
  { name: 'Chats', href: '/', icon: 'bubble.left.and.bubble.right' },
  { name: 'Computers', href: '/computers', icon: 'desktopcomputer' },
] as const;

/**
 * Chats and Computers, as a floating glass pill at the foot of the sidebar, in
 * place of the system tab bar a split tablet hides. The list scrolls under it,
 * so there is something for the glass to refract; `useTabListPadding` is what
 * keeps the last row clear of it.
 */
export function SidebarTabs({ active }: { active: (typeof tabs)[number]['name'] }) {
  const router = useRouter();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const count = useBadge((state) => state.count);
  if (!useSidebarTabs()) return null;
  const badge = attentionBadge(count);

  return (
    <View
      testID="sidebar-tabs"
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: screenPadding, paddingBottom: insets.bottom + spacing.sm }}>
      <Glass style={{ borderRadius: radius.full, overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', gap: spacing.xs, padding: spacing.xs }}>
          {tabs.map(({ name, icon, href }) => {
            const selected = name === active;
            const mark = name === 'Chats' ? badge : null;
            return (
              <Pressable
                key={name}
                testID={`sidebar-tab-${name.toLowerCase()}`}
                accessibilityRole="tab"
                accessibilityLabel={name}
                accessibilityState={{ selected }}
                accessibilityValue={mark ? { text: mark.spoken } : undefined}
                onPress={() => { if (!selected) router.navigate(href); }}
                style={({ pressed }) => ({
                  flex: 1, minHeight: minTouchTarget, borderRadius: radius.full,
                  flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
                  backgroundColor: selected || pressed ? colors.tintMuted : undefined,
                })}>
                <Icon name={icon} size={size.headerGlyph} tintColor={selected ? colors.tint : colors.secondaryLabel} />
                <Text variant="footnote" weight={selected ? '600' : '400'} color={selected ? 'tint' : 'secondary'} style={{ flexShrink: 1 }}>
                  {name}
                </Text>
                {mark && (
                  <View style={{
                    borderRadius: radius.full, paddingHorizontal: spacing.xs, minWidth: size.countBadge, minHeight: size.countBadge,
                    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.attentionMuted,
                  }}>
                    <Text variant="caption2" weight="700" color="attention">{mark.text}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </Glass>
    </View>
  );
}
