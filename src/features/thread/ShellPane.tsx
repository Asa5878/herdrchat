import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';

import { isTerminalAvailable, TerminalView, type TerminalViewHandle } from '../../../modules/herdr-terminal/src';
import { Text } from '@/components/Text';
import { haptics } from '@/components/haptics';
import { AccessoryBar, type StickyModifiers } from '@/features/terminal/AccessoryBar';
import { useTerminalFont } from '@/features/terminal/fontSize';
import { canReconnect, canTakeOver, phaseLabel, phaseMessage, type TerminalPhase } from '@/features/terminal/status';
import type { TerminalPaneRef } from '@/features/terminal/target';
import { useTerminalShell } from '@/features/terminal/useTerminalShell';
import type { TerminalPaneKind } from '@/lib/terminal/command';
import { tabKey, tabTestId, type TerminalTab } from '@/lib/shellTabs';
import { terminalTheme } from '@/lib/terminal/theme';
import type { ServerConnection } from '@/state/connections';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing, terminal } from '@/theme/tokens';

/**
 * One terminal tab: a login shell on the chat's computer (`kind: 'login'`), or
 * an agent's own screen attached privately (`kind: 'agent'`), in the chat's
 * own page rather than a screen of its own.
 *
 * It keeps running while another tab, the chat, or another chat is on screen —
 * the layer hides tabs with `display: none`, never unmounts — so switching
 * back is the same shell with its scrollback, and closing the tab (or the
 * host) is what hangs it up (`useTerminalShell`'s cleanup).
 */
export function ShellPane({ tab, connection, active, top, bottom, onPhase }: {
  /** The tab this pane draws: a shell or an agent's terminal. */
  tab: TerminalTab;
  connection: ServerConnection | null;
  /** This tab is on screen: it takes the keyboard and its size. */
  active: boolean;
  /** The floating thread header's measured height, which its rows start under. */
  top: number;
  bottom: number;
  onPhase: (key: string, phase: TerminalPhase['kind']) => void;
}) {
  const { colors, scheme } = useTheme();
  const view = useRef<TerminalViewHandle>(null);
  const key = tabKey(tab);
  const paneId = tab.kind === 'agent' ? tab.paneId : '';
  const terminalId = tab.kind === 'agent' ? tab.terminalId : null;
  const kind: TerminalPaneKind = tab.kind === 'agent' ? 'agent' : 'login';
  // A login shell has no herdr pane behind it, so it works while an agent
  // holds its own; an agent attaches to its pane by `agent attach`.
  const pane = useMemo<TerminalPaneRef>(() => ({ paneId, kind, terminalId }), [paneId, kind, terminalId]);
  const onOpened = useCallback(() => {
    if (Platform.OS === 'ios' && Platform.isPad) void view.current?.focus();
  }, []);
  const shell = useTerminalShell({ connection, pane, onOpened });
  const theme = useMemo(() => terminalTheme(colors, scheme === 'dark'), [colors, scheme]);
  const fontSize = useTerminalFont((state) => state.size);
  const setFontSize = useTerminalFont((state) => state.set);
  const [modifiers, setModifiers] = useState<StickyModifiers>({ control: false, alt: false });
  const keyboardShown = useKeyboardState((state) => state.isVisible);
  const phase = shell.phase.kind;

  useEffect(() => {
    onPhase(key, phase);
  }, [key, phase, onPhase]);

  // Coming back to a tab takes the keyboard, as opening one does: typing at a
  // shell that does not have it went to nothing.
  useEffect(() => {
    if (active && phase === 'open') void view.current?.focus();
  }, [active, phase]);

  const message = phaseMessage(shell.phase);

  return (
    <View
      testID={tabTestId(tab, 'view')}
      style={{ flex: 1, backgroundColor: colors.systemBackground, paddingTop: top, paddingHorizontal: spacing.xs }}>
      {isTerminalAvailable ? (
        <TerminalView
          ref={view}
          testID={tabTestId(tab, 'terminal')}
          style={{ flex: 1 }}
          shellId={shell.shellId}
          theme={theme}
          fontSize={fontSize}
          minFontSize={terminal.minFontSize}
          maxFontSize={terminal.maxFontSize}
          controlModifier={modifiers.control}
          metaModifier={modifiers.alt}
          onSizeChange={shell.onSizeChange}
          onFontSizeChange={setFontSize}
          onModifiersReset={() => setModifiers({ control: false, alt: false })}
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text variant="footnote" color="secondary">
            This build has no terminal in it. Install a newer one.
          </Text>
        </View>
      )}
      <View style={{ paddingBottom: keyboardShown ? 0 : bottom }}>
        <AccessoryBar
          modifiers={modifiers}
          onModifiers={setModifiers}
          onSend={shell.send}
          onPaste={() => void view.current?.paste()}
          keyboardShown={keyboardShown}
          onToggleKeyboard={() => void (keyboardShown ? view.current?.blur() : view.current?.focus())}
          disabled={phase !== 'open'}
        />
      </View>
      {message !== null && (
        <View
          testID={tabTestId(tab, 'message')}
          pointerEvents="box-none"
          style={{ position: 'absolute', left: spacing.xs, right: spacing.xs, top: top + spacing.md, alignItems: 'center', gap: spacing.xs }}>
          <Text variant="footnote" color={phase === 'failed' || phase === 'closed' ? 'attention' : 'secondary'}>
            {phaseLabel(shell.phase)} · {message}
          </Text>
          {canReconnect(shell.phase) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              {canTakeOver(shell.phase) && (
                <Pressable
                  onPress={() => {
                    haptics.light();
                    shell.takeOver();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Take over"
                  testID={tabTestId(tab, 'takeover')}>
                  <Text variant="subhead" weight="600" color="tint">
                    Take over
                  </Text>
                </Pressable>
              )}
              <Pressable
                onPress={() => {
                  haptics.light();
                  shell.reconnect();
                }}
                accessibilityRole="button"
                accessibilityLabel={tab.kind === 'shell' ? 'Reconnect this shell' : 'Reconnect this terminal'}
                testID={tabTestId(tab, 'reconnect')}>
                <Text variant="subhead" weight="600" color="tint">
                  Reconnect
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
