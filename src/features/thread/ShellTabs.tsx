import { Pressable, ScrollView, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { haptics } from '@/components/haptics';
import { CHAT_TAB } from '@/lib/shellTabs';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, size, spacing } from '@/theme/tokens';

/** One tab in the chat's strip: a login shell, an agent's terminal, or a file. */
export interface ShellTabModel {
  /** `tabKey`: `shell:1`, `agent:w6:p1`, `file:/srv/a.md`. */
  key: string;
  label: string;
  /** The tab pill's own test id, e.g. `shell-tab-1` or `agent-tab-w6-p1`. */
  testId: string;
  kind: 'shell' | 'agent' | 'file';
  /** Opening, or opened and not yet reported as up. */
  busy: boolean;
  failed: boolean;
}

export interface ShellTabsProps {
  tabs: readonly ShellTabModel[];
  /** The chat itself (`CHAT_TAB`), or a terminal tab's key. */
  active: string;
  canAdd: boolean;
  onSelect: (tab: string) => void;
  onNew: () => void;
  onClose: (key: string) => void;
}

const PILL_HEIGHT = 26;
/** The pill is 26 tall; the target is `minTouchTarget` with this around it. */
const PILL_HIT = { top: 9, bottom: 9, left: 2, right: 2 } as const;

/**
 * The chat's terminal tabs, beside its status line: Chat first, then a tab per
 * login shell and per agent terminal. The row scrolls sideways rather than
 * shrinking, so a tab keeps the whole of its name; the chat's own details
 * yield first (`fitParts`).
 *
 * A tab is 26 points tall so the header keeps the height it had on a phone,
 * with `hitSlop` bringing the target to the HIG's 44.
 */
export function ShellTabs({ tabs, active, onSelect, onClose }: Omit<ShellTabsProps, 'onNew' | 'canAdd'>) {
  const { colors } = useTheme();
  return (
    <ScrollView
      testID="shell-tabs"
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={{ flex: 1, minWidth: 0 }}
      contentContainerStyle={{ alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xxs }}>
      <ChatTab selected={active === CHAT_TAB} onPress={() => onSelect(CHAT_TAB)} />
      {tabs.map((tab) => (
        <Pill
          key={tab.key}
          testID={tab.testId}
          label={tab.label}
          selected={active === tab.key}
          onPress={() => onSelect(tab.key)}
          onClose={() => onClose(tab.key)}
          closingLabel={`Close ${tab.label}`}
          // A tab that failed says so before its name, as the terminal's own
          // status would; a ring while it opens.
          leading={tab.failed ? 'attention' : undefined}
          busy={tab.busy}
          glyph={tab.kind === 'file' ? 'doc' : undefined}
          tint={colors.label}
        />
      ))}
    </ScrollView>
  );
}

function ChatTab({ selected, onPress }: { selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pill
      testID="shell-tab-chat"
      label="Chat"
      selected={selected}
      onPress={onPress}
      tint={selected ? colors.tint : colors.secondaryLabel}
      glyph="bubble.left.and.bubble.right"
    />
  );
}

function Pill({ testID, label, selected, onPress, onClose, closingLabel, leading, busy, tint, glyph }: {
  testID: string;
  label: string;
  selected: boolean;
  onPress: () => void;
  onClose?: () => void;
  closingLabel?: string;
  /** `attention`: the terminal failed; it says so with a dot. */
  leading?: 'attention';
  busy?: boolean;
  tint: string;
  glyph?: 'bubble.left.and.bubble.right' | 'terminal' | 'doc';
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        height: PILL_HEIGHT,
        borderRadius: radius.xs,
        backgroundColor: selected ? colors.tintMuted : colors.fillSubtle,
      }}>
      <Pressable
        onPress={() => {
          haptics.selection();
          onPress();
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        testID={testID}
        hitSlop={PILL_HIT}
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm, height: PILL_HEIGHT }}>
        {glyph !== undefined && <Icon name={glyph} size={12} tintColor={tint} />}
        <Text variant="caption" color={selected ? 'tint' : 'secondary'} numberOfLines={1}>
          {label}
        </Text>
        {leading === 'attention' && (
          <View style={{ width: 5, height: 5, borderRadius: radius.full, backgroundColor: colors.attention }} />
        )}
        {busy === true && (
          <View style={{ width: 5, height: 5, borderRadius: radius.full, borderWidth: 1, borderColor: colors.tertiaryLabel }} />
        )}
      </Pressable>
      {selected && onClose !== undefined && (
        <Pressable
          onPress={() => {
            haptics.selection();
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel={closingLabel ?? 'Close terminal tab'}
          testID={`${testID}-close`}
          hitSlop={PILL_HIT}
          style={{ paddingRight: spacing.sm, paddingLeft: spacing.xxs, height: PILL_HEIGHT, justifyContent: 'center' }}>
          <Icon name="xmark" size={size.statusDot * 2} tintColor={colors.secondaryLabel} />
        </Pressable>
      )}
    </View>
  );
}

/** The header's new-shell control: the agent terminal's glyph with a plus beside it. */
export function NewShellIcon({ tint }: { tint: string }) {
  return (
    <View>
      <Icon name="terminal" size={size.headerGlyph} tintColor={tint} fallback={<Text>{'>_'}</Text>} />
      <View style={{ position: 'absolute', right: -5, bottom: -3 }}>
        <Icon name="plus" size={10} tintColor={tint} />
      </View>
    </View>
  );
}
