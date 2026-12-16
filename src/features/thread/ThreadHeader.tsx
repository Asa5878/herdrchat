import { useFocusEffect } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { macWindow } from '../../../modules/herdr-device/src';
import { useSplitSidebar } from '@/components/AdaptiveColumns';
import { TypingDots } from '@/components/Activity';
import { EdgeFade, Glass } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { haptics } from '@/components/haptics';
import { Text } from '@/components/Text';
import { NewShellIcon, ShellTabs, type ShellTabsProps } from '@/features/thread/ShellTabs';
import { CHAT_TAB } from '@/lib/shellTabs';
import { StopButton } from '@/features/thread/StopButton';
import type { ThreadState } from '@/features/thread/useThread';
import { chatTitle, sameName } from '@/lib/chatTitle';
import { agentName, type AgentStatus } from '@/lib/herdr/models';
import { modelDisplayName, type settingsFromNotes } from '@/lib/transcript/sessionMeta';
import { useTheme } from '@/theme/ThemeProvider';
import { glass, minTouchTarget, radius, size, spacing, threadGutter } from '@/theme/tokens';

/**
 * The thread's header: back, the chat's title over its line of detail and
 * status, the terminal, the tool toggle, and stop or reload. `children` are
 * the banners under it.
 *
 * It floats over the list and is rendered after it, so native blur samples
 * the scrolling content. The material reaches the screen edge; only the
 * controls take insets.
 */
export function ThreadHeader({
  heading, parts, status, dimmed, statusText, onBack, onTerminal, onStop, onReload, onHeight, shellTabs, children,
}: {
  heading: string;
  /** The line under the title, most telling first (`threadHeading`). */
  parts: readonly string[];
  status: AgentStatus;
  /** Offline or reconnecting: the dot does not claim the agent's state. */
  dimmed: boolean;
  statusText: string | null;
  onBack?: () => void;
  /** Absent: no terminal can open here. */
  onTerminal?: () => void;
  onStop: (hard: boolean) => void;
  onReload: () => void;
  onHeight: (height: number) => void;
  /**
   * The chat's terminal tabs (login shells and agent terminals), on a wide
   * screen: absent on a phone, where a terminal is a screen of its own.
   */
  shellTabs?: ShellTabsProps;
  children?: ReactNode;
}) {
  /** A terminal tab is on screen: stop/reload act on the chat alone. */
  const inTerminal = shellTabs !== undefined && shellTabs.active !== CHAT_TAB;
  const { colors } = useTheme();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const sidebar = useSplitSidebar();
  /** A wide split pane with room for the title and its status line on one row. */
  const inline = !macWindow && sidebar !== null && windowWidth - sidebar >= size.threadHeaderInlineFrom;
  const hasTabs = shellTabs !== undefined && shellTabs.tabs.length > 0;
  useFocusEffect(useCallback(() => {
    const scene = macWindow;
    if (!scene) return;
    void scene.setWindowTitle(heading);
    return () => { void scene.setWindowTitle(null); };
  }, [heading]));
  /** The line's width, once laid out; until then every part shows. */
  const [lineWidth, setLineWidth] = useState<number | null>(null);
  const tone = status === 'blocked' ? 'attention' : 'secondary';
  const reserved = (statusText?.length ?? 0) + (status === 'working' ? TYPING_DOTS_CHARS : 0);
  const subtitle = (lineWidth === null ? parts : fitParts(parts, reserved, lineWidth, size.captionCharWidth * fontScale)).join(' · ');
  return (
    <View
      testID="thread-header-overlay"
      pointerEvents="box-none"
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      style={{ position: 'absolute', top: 0, left: 0, right: 0 }}>
      {/* On Mac the system draws the chat title. Dock the remaining controls
          directly below it, without the floating header's extra fade space. */}
      <View testID="thread-header" style={macWindow
        ? { backgroundColor: colors.systemBackground, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator }
        : { paddingBottom: glass.edgeTail }}>
        {!macWindow && <EdgeFade />}
        <SafeAreaView testID="thread-header-safe-area" edges={macWindow ? ['left', 'right'] : ['top', 'left', 'right']}>
          <View testID="thread-header-column" style={{ width: '100%' }}>
            <View style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: macWindow ? spacing.sm : spacing.md,
              paddingHorizontal: threadGutter,
              paddingVertical: macWindow ? 0 : spacing.sm,
            }}>
              {onBack !== undefined && (
                <Glass interactive style={{ borderRadius: radius.full, overflow: 'hidden' }}>
                  <Pressable
                    onPress={onBack}
                    accessibilityRole="button"
                    accessibilityLabel="Back to chats"
                    testID="thread-back"
                    style={{ width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="chevron.left" size={20} tintColor={colors.label} fallback={<Text>‹</Text>} />
                  </Pressable>
                </Glass>
              )}
              <View
                testID={inline ? 'thread-heading-inline' : undefined}
                style={inline
                  ? { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md }
                  : { flex: 1, minWidth: 0, gap: spacing.xxs }}>
                {!macWindow && (
                  <Text
                    testID="thread-title"
                    variant="headline"
                    numberOfLines={1}
                    style={inline ? { maxWidth: '50%' } : undefined}>
                    {heading}
                  </Text>
                )}
                <View
                  testID="thread-line"
                  onLayout={(event) => setLineWidth(event.nativeEvent.layout.width)}
                  style={[
                    { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
                    inline && { flex: 1, minWidth: 0 },
                  ]}>
                  <View style={{ width: size.statusDot, height: size.statusDot, borderRadius: radius.full, backgroundColor: dimmed ? colors.secondaryLabel : statusColor(status, colors) }} />
                  {subtitle.length > 0 && (
                    // The whole line for VoiceOver: the parts left out for width
                    // (the model, the effort) are still this chat's state.
                    <Text testID="thread-meta" variant="caption" color={tone} style={{ flexShrink: 1 }} numberOfLines={1} accessibilityLabel={parts.join(' · ')}>
                      {subtitle}
                    </Text>
                  )}
                  {/*
                    The connection before the agent, in its own text after the
                    line, which never shrinks: at the end of one truncated line
                    it was the first word cut, and a host's name in front
                    made that the usual case, leaving the dot's colour as the
                    only status on a phone.
                  */}
                  <Text testID="thread-status" variant="caption" color={tone} style={{ flexShrink: 0 }} numberOfLines={1}>
                    {subtitle.length > 0 ? `· ${statusText}` : statusText}
                  </Text>
                  {status === 'working' && <TypingDots size={3.5} />}
                  {!inline && shellTabs !== undefined && shellTabs.tabs.length > 0 && (
                    <ShellTabs
                      tabs={shellTabs.tabs}
                      active={shellTabs.active}
                      onSelect={shellTabs.onSelect}
                      onClose={shellTabs.onClose}
                    />
                  )}
                </View>
              </View>
              {/* A login shell on this chat's computer, in the chat's own
                  page: a tab, not a screen it navigates to. */}
              {shellTabs !== undefined && (
                <Glass interactive style={{ borderRadius: radius.full, overflow: 'hidden' }}>
                  <Pressable
                    onPress={() => {
                      haptics.light();
                      shellTabs.onNew();
                    }}
                    disabled={!shellTabs.canAdd}
                    accessibilityRole="button"
                    accessibilityLabel="New shell"
                    accessibilityState={{ disabled: !shellTabs.canAdd }}
                    testID="thread-shell-new"
                    style={{ width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center', opacity: shellTabs.canAdd ? 1 : 0.35 }}>
                    <NewShellIcon tint={colors.label} />
                  </Pressable>
                </Glass>
              )}
              {/* The agent's own screen, for what the chat cannot show:
                  a panel it does not know, a login prompt, a TUI. On a wide
                  screen this opens or brings forward its terminal tab, as the
                  shells beside it do, even while another terminal is on screen. */}
              {onTerminal !== undefined && (
                <Glass interactive style={{ borderRadius: radius.full, overflow: 'hidden' }}>
                  <Pressable
                    onPress={() => {
                      haptics.selection();
                      onTerminal();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Terminal"
                    testID="thread-terminal"
                    style={{ width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="terminal" size={size.headerGlyph} tintColor={colors.label} fallback={<Text>{'>_'}</Text>} />
                  </Pressable>
                </Glass>
              )}
              <View pointerEvents={inTerminal ? 'none' : 'auto'} style={{ opacity: inTerminal ? 0.35 : 1 }}>
                <Glass interactive style={{ borderRadius: radius.full, overflow: 'hidden' }}>
                  {status === 'working' ? (
                    <StopButton onStop={onStop} />
                  ) : (
                    <Pressable
                      onPress={() => {
                        haptics.light();
                        onReload();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Reload this conversation"
                      accessibilityState={{ disabled: inTerminal }}
                      testID="thread-reload"
                      style={{ width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="arrow.clockwise" size={size.headerGlyph} tintColor={colors.label} fallback={<Text>↻</Text>} />
                    </Pressable>
                  )}
                </Glass>
              </View>
            </View>
            {/*
              Beside the title the status line leaves no room for the chat's
              tabs: on a wide pane they get a row of their own, and none at all
              when there is nothing open to switch to.
            */}
            {inline && hasTabs && shellTabs !== undefined && (
              <View testID="thread-tabs-row" style={{ flexDirection: 'row', paddingHorizontal: threadGutter }}>
                <ShellTabs
                  tabs={shellTabs.tabs}
                  active={shellTabs.active}
                  onSelect={shellTabs.onSelect}
                  onClose={shellTabs.onClose}
                />
              </View>
            )}
            {children}
          </View>
        </SafeAreaView>
      </View>
    </View>
  );
}

/**
 * What the header says: the chat's name, and the line of detail under it.
 *
 * The name is its session's title, as the row has it (`chatTitle`). What the
 * host says now wins over what the link carried (`title`), which may be stale
 * after a rename or a retitle; the link's is shown only until the first poll
 * lands. Without either, 'Chat' rather than an internal id like 'w7' (#113).
 *
 * A chat titled by its session names its workspace in the line instead,
 * first, as its row's line does. One agent of several also says which agent
 * it is, after the workspace. Both read from the agents the poll bound, so
 * they wait for the first poll rather than guessing.
 */
export function threadHeading(
  thread: Pick<ThreadState, 'sessionTitle' | 'agentName' | 'workspaceLabel' | 'agents' | 'sessionMeta' | 'workingDirName'>,
  { title, paneId, hostLabel, commanded }: {
    title: string | undefined;
    paneId: string | undefined;
    /** The host's name, when it is not the selected host. */
    hostLabel: string | null;
    /** A /model or /effort that has just run, which wins over the last reply's. */
    commanded: ReturnType<typeof settingsFromNotes>;
  }
): { heading: string; parts: string[] } {
  const polledTitle = chatTitle({
    sessionTitle: thread.sessionTitle,
    agentName: thread.agentName,
    workspaceLabel: thread.workspaceLabel,
    workspaceId: null,
    // One agent's chat of a workspace running several is titled by its session;
    // a name someone gave the workspace titles the workspace's own chat (`rowTitle`).
    folders: paneId === undefined || paneId === '' ? thread.agents.map((agent) => agent.cwd) : undefined,
  });
  const linkTitle = title?.trim() ?? '';
  const effort = commanded.effort ?? thread.sessionMeta?.effort ?? null;
  const paneAgent = paneId === undefined || paneId === '' ? undefined : thread.agents[0];
  const workspaceLine = thread.workspaceLabel !== null && !sameName(polledTitle, thread.workspaceLabel) ? thread.workspaceLabel : null;
  const heading = polledTitle !== '' ? polledTitle : linkTitle !== '' ? linkTitle : 'Chat';
  const parts = [
    // The host first: the same folder on two computers is two chats.
    hostLabel,
    workspaceLine,
    paneAgent === undefined ? null : agentName(paneAgent.agent),
    commanded.model ?? modelDisplayName(thread.sessionMeta?.model ?? null),
    // "high effort", not a bare "high" that could be anything.
    effort === null ? null : `${effort} effort`,
    // The folder, unless the workspace's own name or the title already said
    // it: a chat titled by its folder read "docs" and then "docs" again under
    // it (HC-112). The line is one line, and the less said the less is cut.
    sameName(workspaceLine, thread.workingDirName) || sameName(heading, thread.workingDirName) ? null : thread.workingDirName,
  ].filter((part): part is string => part !== null);
  return { heading, parts };
}

/** Room the typing dots take after "working", in characters. */
const TYPING_DOTS_CHARS = 4;

/**
 * The parts of the header's line that fit whole beside `reserved` characters
 * of status, in a line `width` wide: the first always, the rest while they
 * fit. One line cut to "her… · waiting" or "notes ·…" said nothing (HC-113);
 * fewer parts said whole read better than more parts cut.
 */
export function fitParts(parts: readonly string[], reserved: number, width: number, charWidth: number): string[] {
  const room = Math.floor(width / charWidth) - reserved - SEPARATOR.length;
  const kept: string[] = [];
  for (const part of parts) {
    const length = kept.reduce((sum, line) => sum + line.length + SEPARATOR.length, 0) + part.length;
    if (kept.length > 0 && length > room) break;
    kept.push(part);
  }
  return kept;
}

const SEPARATOR = ' · ';

/**
 * The word after the header's line. The connection before the agent: "online"
 * under a banner saying the chat is offline or paused contradicted it (#4
 * acceptance).
 */
export function statusText(status: AgentStatus, offline: boolean, paused: boolean): string | null {
  if (offline) return 'offline';
  if (paused) return 'reconnecting';
  switch (status) {
    case 'working':
      return 'working';
    case 'blocked':
      // As the list's group says it. "waiting for reply" left the rest of
      // the line a few letters on a phone (HC-113).
      return 'needs you';
    case 'done':
      return 'done';
    case 'idle':
      return 'online';
    default:
      return null;
  }
}

function statusColor(status: AgentStatus, colors: ReturnType<typeof useTheme>['colors']): string {
  if (status === 'blocked') return colors.attention;
  if (status === 'working' || status === 'done') return colors.tint;
  return colors.tertiaryLabel;
}
