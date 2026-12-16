import { useCallback } from 'react';

import { openRemoteFile } from './navigation';

/**
 * The callback a thread hands down to its bubbles and Markdown: a path the
 * conversation names, opened as a tab on a wide screen or as a screen on a
 * phone.
 */
export function useOpenRemoteFileAction({ tabbed, openTab, connectionId }: {
  /** A wide screen with a tab strip, where the file opens beside the chat. */
  tabbed: boolean;
  openTab: (path: string, title?: string) => void;
  connectionId: string;
}) {
  return useCallback(
    (path: string, title?: string) => openRemoteFile({ tabbed, openTab, connectionId, path, title }),
    [tabbed, openTab, connectionId]
  );
}
