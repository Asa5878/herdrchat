import { Directory, File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';

import { base64Bytes, remoteCacheName, remoteFileKind, type RemoteFileKind } from '@/lib/pathLinks';
import { downloadFile } from '@/lib/files/remoteFiles';
import { INSTALL_TIMEOUT_MS } from '@/lib/herdr/timeouts';
import { clientFor, type ServerConnection } from '@/state/connections';

/**
 * A file a transcript points at, fetched over the chat's own SSH connection
 * and kept in the phone's cache while it is on screen.
 *
 * The same command the Files tab uses (`downloadFile`), with its size cap: a
 * path tapped in a bubble is a file the agent wrote, and the phone's copy is
 * only for showing it. Pictures become a `file://` uri, text is read back, and
 * anything else is offered as a download.
 */
export type RemoteFile =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | {
      kind: 'ready';
      fileKind: RemoteFileKind;
      /** The cached copy, `file://…`; the same for pictures and downloads. */
      uri: string;
      /** The text of a text or markdown file; null otherwise. */
      text: string | null;
      size: number;
    };

/** More than this is paged off the screen: a phone is not a hex editor. */
const MAX_TEXT_CHARS = 400_000;

export function remoteFilesFolder(): Directory {
  const folder = new Directory(Paths.cache, 'remote-files');
  folder.create({ idempotent: true, intermediates: true });
  return folder;
}

/** Deletes every cached copy. Best effort: the next open fetches it again. */
export function clearRemoteFiles(): void {
  try {
    const folder = new Directory(Paths.cache, 'remote-files');
    if (folder.exists) folder.delete();
  } catch {
    // Nothing to report: a stale copy only costs cache space.
  }
}

export function useRemoteFile(connection: ServerConnection | null, path: string) {
  // The result of one fetch, tagged with what it was for: a new path or reload
  // shows "loading" without a state write in an effect body.
  const [fetched, setFetched] = useState<{ path: string; attempt: number; state: RemoteFile } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (connection === null) return;
    let alive = true;
    void (async () => {
      const landed = await downloadFile(clientFor(connection).transport, path, INSTALL_TIMEOUT_MS);
      if (!alive) return;
      if (!landed.ok) {
        setFetched({ path, attempt, state: { kind: 'failed', message: landed.message } });
        return;
      }
      try {
        const bytes = landed.value;
        const fileKind = remoteFileKind(path);
        const copy = new File(remoteFilesFolder(), remoteCacheName(path));
        if (copy.exists) copy.delete();
        copy.create();
        copy.write(bytes, { encoding: 'base64' });
        const text = fileKind === 'text' || fileKind === 'markdown' ? await copy.text() : null;
        if (!alive) return;
        setFetched({
          path,
          attempt,
          state: {
            kind: 'ready',
            fileKind,
            uri: copy.uri,
            text: text === null ? null : text.slice(0, MAX_TEXT_CHARS),
            size: base64Bytes(bytes),
          },
        });
      } catch (thrown) {
        if (!alive) return;
        setFetched({ path, attempt, state: { kind: 'failed', message: thrown instanceof Error ? thrown.message : String(thrown) } });
      }
    })();
    return () => {
      alive = false;
    };
  }, [connection, path, attempt]);

  const state: RemoteFile = connection === null
    ? { kind: 'failed', message: 'This computer is not connected.' }
    : fetched !== null && fetched.path === path && fetched.attempt === attempt
      ? fetched.state
      : { kind: 'loading' };

  return { state, reload: () => setAttempt((value) => value + 1) };
}
