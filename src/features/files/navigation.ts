import { router } from 'expo-router';

/**
 * Where a tapped path in a conversation opens: the chat's own tab strip on a
 * wide screen (beside its shells), or a screen of its own on a phone, as a
 * terminal opens. The caller supplies which, since only the screen knows.
 */
export function openRemoteFile({ tabbed, openTab, connectionId, path, title }: {
  tabbed: boolean;
  openTab: (path: string, title?: string) => void;
  connectionId: string;
  path: string;
  title?: string;
}) {
  if (tabbed) {
    openTab(path, title);
    return;
  }
  router.push({
    pathname: '/chat/file',
    params: { connectionId, path, ...(title === undefined ? {} : { title }) },
  });
}
