import { useRouter } from 'expo-router';

import { RemoteFileView } from './RemoteFileView';
import { Screen } from '@/components/Screen';
import { useConnectionFor } from '@/state/connections';

/**
 * A file from a chat's computer, opened from a path in the conversation on a
 * phone: a screen of its own above the chat, as a terminal is. On a wide
 * screen it is a tab instead (`ChatTabsLayer`), so nothing pushes here.
 */
export function FileRoute({ connectionId, path }: { connectionId: string; path: string }) {
  const router = useRouter();
  const connection = useConnectionFor(connectionId);
  return (
    <Screen presentation="edge-to-edge">
      <RemoteFileView connection={connection} path={path} top={0} bottom={0} onBack={() => router.back()} />
    </Screen>
  );
}
