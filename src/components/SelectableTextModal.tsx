import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from './Text';
import { useTheme } from '@/theme/ThemeProvider';
import { minTouchTarget, screenPadding, spacing } from '@/theme/tokens';

/**
 * A message as one selectable run of text.
 *
 * The thread draws a message as blocks — a paragraph per `Text`, a row per
 * list item, a cell per table column — because each needs its own layout. A
 * selection cannot cross those views on either platform, and on the bubble the
 * long press already belongs to the copy sheet. So the whole message is shown
 * here as a single `Text`: long press starts a selection, and its handles run
 * from the first line to the last. Plain text, no styling: what is on the
 * clipboard is what the agent wrote.
 */
export function SelectableTextModal({ title, text, onClose }: {
  title: string;
  text: string;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} testID="select-text-modal">
      <View
        accessibilityViewIsModal
        style={{
          flex: 1,
          backgroundColor: colors.systemBackground,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            paddingHorizontal: screenPadding,
            paddingVertical: spacing.sm,
          }}>
          <Text variant="headline" style={{ flex: 1 }} numberOfLines={1}>
            {title}
          </Text>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            testID="select-text-close"
            hitSlop={spacing.sm}
            style={{ minWidth: minTouchTarget, minHeight: minTouchTarget, alignItems: 'flex-end', justifyContent: 'center' }}>
            <Text variant="subhead" weight="600" color="tint">
              Done
            </Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: screenPadding, paddingBottom: spacing.xxl }}>
          <Text testID="select-text-body" selectable>
            {text}
          </Text>
        </ScrollView>
      </View>
    </Modal>
  );
}
