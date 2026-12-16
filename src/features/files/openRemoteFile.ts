import { createContext, useContext } from 'react';

/**
 * Opens a file a transcript points at, on the chat's own computer. Provided by
 * the thread screen, which knows the host and whether a wide screen keeps it
 * as a tab; null where nothing can open one (a preview card, a shared list), in
 * which case the path stays plain text.
 */
export type OpenRemoteFile = (path: string, title?: string) => void;

const Opener = createContext<OpenRemoteFile | null>(null);

export const RemoteFileOpenProvider = Opener.Provider;

export function useOpenRemoteFile(): OpenRemoteFile | null {
  return useContext(Opener);
}
