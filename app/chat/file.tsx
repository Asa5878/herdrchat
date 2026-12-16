import { useLocalSearchParams } from 'expo-router';

import { FileRoute } from '@/features/files/FileRoute';

/**
 * A file opened from a chat's path, pushed above whatever opened it. Keyed by
 * path so another file is another screen, never this one re-pointed.
 */
export default function ChatFile() {
  const params = useLocalSearchParams<{ connectionId?: string; path?: string }>();
  return (
    <FileRoute
      key={`${params.connectionId ?? ''}:${params.path ?? ''}`}
      connectionId={params.connectionId ?? ''}
      path={params.path ?? ''}
    />
  );
}
