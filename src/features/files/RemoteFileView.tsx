import { useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import * as Sharing from 'expo-sharing';

import { Icon } from '@/components/Icon';
import { Markdown } from '@/components/Markdown';
import { Text } from '@/components/Text';
import { haptics } from '@/components/haptics';
import { remoteFileTitle } from '@/lib/pathLinks';
import type { ServerConnection } from '@/state/connections';
import { useTheme } from '@/theme/ThemeProvider';
import { minTouchTarget, radius, size, spacing } from '@/theme/tokens';
import { useRemoteFile } from './useRemoteFile';

/** A file size a person reads: 12 KB, 3.4 MB. */
function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / 1024 / 102.4) / 10} MB`;
}

/**
 * A file from the chat's computer, fetched over its SSH connection and shown
 * in place: a picture, markdown, plain text, or a download for anything else.
 *
 * It draws inside a chat (a wide screen's tab, starting under the thread's
 * floating header) or as a screen of its own on a phone, where `onBack` gives
 * it a way out.
 */
export function RemoteFileView({ connection, path, top, bottom, onBack }: {
  connection: ServerConnection | null;
  /** The host path, as the transcript carries it. */
  path: string;
  /** The floating chat header's measured height. */
  top: number;
  /** Safe-area room at the bottom, for a screen of its own. */
  bottom: number;
  onBack?: () => void;
}) {
  const { colors } = useTheme();
  const { state, reload } = useRemoteFile(connection, path);
  const [sharing, setSharing] = useState(false);
  const title = remoteFileTitle(path);

  const share = async () => {
    if (state.kind !== 'ready' || sharing) return;
    setSharing(true);
    haptics.selection();
    try {
      // React Native's Share takes a file only on iOS; Android's share sheet
      // needs a content URI, which expo-sharing makes.
      if (Platform.OS === 'ios') await Share.share({ url: state.uri });
      else await Sharing.shareAsync(state.uri);
    } catch {
      // Dismissing the sheet is not a failure worth a banner.
    } finally {
      setSharing(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.systemBackground, paddingTop: top, paddingBottom: bottom }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          paddingHorizontal: spacing.md,
          paddingBottom: spacing.xs,
        }}>
        {onBack !== undefined && (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Back"
            testID="remote-file-back"
            hitSlop={spacing.sm}
            style={{ width: minTouchTarget, height: minTouchTarget, justifyContent: 'center' }}>
            <Icon name="chevron.left" size={size.headerGlyph} tintColor={colors.tint} />
          </Pressable>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant="subhead" weight="600" numberOfLines={1}>
            {title}
          </Text>
          <Text variant="caption" color="secondary" numberOfLines={1}>
            {path}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            haptics.light();
            reload();
          }}
          accessibilityRole="button"
          accessibilityLabel="Reload this file"
          testID="remote-file-reload"
          style={{ width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="arrow.clockwise" size={size.headerGlyph} tintColor={colors.secondaryLabel} />
        </Pressable>
        {state.kind === 'ready' && (
          <Pressable
            onPress={() => void share()}
            accessibilityRole="button"
            accessibilityLabel="Share this file"
            testID="remote-file-share"
            style={{ width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="square.and.arrow.up" size={size.headerGlyph} tintColor={colors.secondaryLabel} />
          </Pressable>
        )}
      </View>

      {state.kind === 'loading' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.secondaryLabel} />
        </View>
      ) : state.kind === 'failed' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl, gap: spacing.sm }}>
          <Icon name="doc" size={size.headerGlyph} tintColor={colors.secondaryLabel} />
          <Text variant="footnote" color="secondary" style={{ textAlign: 'center' }}>
            {state.message}
          </Text>
          <Pressable
            onPress={() => {
              haptics.light();
              reload();
            }}
            accessibilityRole="button"
            accessibilityLabel="Try again"
            testID="remote-file-retry"
            style={{ minHeight: minTouchTarget, justifyContent: 'center' }}>
            <Text variant="subhead" weight="600" color="tint">
              Try again
            </Text>
          </Pressable>
        </View>
      ) : state.fileKind === 'image' ? (
        <Image
          source={{ uri: state.uri }}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
          accessibilityLabel={title}
          testID="remote-file-picture"
          style={{ flex: 1, margin: spacing.md, borderRadius: radius.sm }}
        />
      ) : state.fileKind === 'markdown' ? (
        <ScrollView
          testID="remote-file-markdown"
          contentContainerStyle={{ paddingHorizontal: spacing.md, paddingBottom: spacing.xl }}>
          <Markdown text={state.text ?? ''} />
        </ScrollView>
      ) : state.fileKind === 'text' ? (
        <ScrollView
          testID="remote-file-text"
          contentContainerStyle={{ paddingHorizontal: spacing.md, paddingBottom: spacing.xl }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text variant="footnote" mono selectable testID="remote-file-text-body">
              {/* Long files are cut for the screen; the copy on the host has it all. */}
              {state.text ?? ''}
              {(state.text?.length ?? 0) >= 400_000 ? '\n\n… the rest of this file is not shown. Share it to read it all.' : ''}
            </Text>
          </ScrollView>
        </ScrollView>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl, gap: spacing.sm }}>
          <Icon name="doc" size={size.headerGlyph} tintColor={colors.secondaryLabel} />
          <Text variant="footnote" color="secondary" style={{ textAlign: 'center' }}>
            {title} · {sizeLabel(state.size)}
          </Text>
          <Text variant="caption2" color="secondary" style={{ textAlign: 'center' }}>
            This kind of file has no viewer here. Share it to open it on this device.
          </Text>
          <Pressable
            onPress={() => void share()}
            accessibilityRole="button"
            accessibilityLabel="Share this file"
            testID="remote-file-download"
            style={{ minHeight: minTouchTarget, justifyContent: 'center' }}>
            <Text variant="subhead" weight="600" color="tint">
              Share
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
