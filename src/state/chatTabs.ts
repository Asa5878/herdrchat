import type * as SQLite from 'expo-sqlite';
import { create } from 'zustand';

import {
  CHAT_TAB,
  addShellTab,
  openAgentTab,
  openFileTab,
  tabAfterClose,
  tabKey,
  type TerminalTab,
} from '@/lib/shellTabs';
import { deleteChatTab, loadChatTabs, saveChatTab, type StoredChatTabs } from './db';

/** What a terminal last told its tab: a dot while it opens, a warning when it failed. */
export type TabPhase = 'waiting' | 'opening' | 'open' | 'closed' | 'failed';

/** The agent pane an agent tab attaches to. */
export interface AgentTabInfo {
  paneId: string;
  terminalId: string | null;
  label: string;
}

/** A file from the chat's computer, opened from a path in the conversation. */
export interface FileTabInfo {
  path: string;
  title: string;
}

/**
 * One chat's terminal tabs, for as long as the app runs, and the stored strip
 * it was restored from.
 *
 * The tab strip is the chat's own: switching to another chat keeps it, and
 * its terminals stay mounted in `ChatTabsLayer`, so coming back is the same
 * shell, working directory, scrollback and running program. Its session
 * signature is the chat's identity: a reused workspace slot starts with no
 * tabs, and a restored strip waits until the session it was saved for is
 * confirmed before it mounts or opens anything.
 */
export interface ChatTabsEntry {
  connectionId: string;
  /** The chat key (`chatKey`: the workspace, or workspace/pane for one agent's chat). */
  chat: string;
  sessionSig: string | null;
  tabs: readonly TerminalTab[];
  /** The chat itself, or the key (`tabKey`) of the terminal tab on screen. */
  active: string;
  /**
   * Runtime only: confirmed for this launch and hosted by the terminal layer.
   * A strip restored from SQLite stays false until `touch` confirms its session.
   */
  mounted: boolean;
  /** Runtime only: each tab's last reported phase. */
  phases: Readonly<Record<string, TabPhase>>;
}

interface ChatTabsState {
  entries: Readonly<Record<string, ChatTabsEntry>>;
  hydrate: (rows: readonly StoredChatTabs[]) => void;
  /** Confirms the session this chat's tabs belong to, mounting a restored strip once it matches. */
  touch: (connectionId: string, chat: string, sessionSig: string | null) => void;
  addShell: (connectionId: string, chat: string, sessionSig: string | null) => void;
  openAgent: (connectionId: string, chat: string, sessionSig: string | null, agent: AgentTabInfo) => void;
  /** Opens a file from the chat's computer as a tab, or brings its tab forward. */
  openFile: (connectionId: string, chat: string, sessionSig: string | null, file: FileTabInfo) => void;
  select: (connectionId: string, chat: string, active: string) => void;
  close: (connectionId: string, chat: string, key: string) => void;
  reportPhase: (connectionId: string, chat: string, key: string, phase: TabPhase) => void;
  forgetConnection: (connectionId: string) => void;
  forgetWorkspace: (connectionId: string, workspaceId: string) => void;
  reset: () => void;
}

/** The key a chat's tab strip is stored under, the same shape as a draft's. */
export const tabsEntryKey = (connectionId: string, chat: string): string => `${connectionId}\n${chat}`;

let hydrating = false;

function freshEntry(connectionId: string, chat: string, sessionSig: string | null): ChatTabsEntry {
  return {
    connectionId,
    chat,
    sessionSig,
    tabs: [],
    active: CHAT_TAB,
    mounted: true,
    phases: {},
  };
}

/** The persisted part of an entry: runtime phase dots and `mounted` do not write rows. */
function sameStored(a: ChatTabsEntry, b: ChatTabsEntry): boolean {
  return a.connectionId === b.connectionId &&
    a.chat === b.chat &&
    a.sessionSig === b.sessionSig &&
    a.active === b.active &&
    a.tabs === b.tabs;
}

export const useChatTabs = create<ChatTabsState>((set) => ({
  entries: {},
  hydrate: (rows) => {
    hydrating = true;
    try {
      set((state) => {
        const entries = { ...state.entries };
        for (const row of rows) {
          const key = tabsEntryKey(row.connectionId, row.chat);
          // A strip the running app already changed is newer than the row.
          if (entries[key] !== undefined) continue;
          entries[key] = {
            connectionId: row.connectionId,
            chat: row.chat,
            sessionSig: row.sessionSig,
            tabs: row.tabs,
            active: row.active,
            mounted: false,
            phases: {},
          };
        }
        return { entries };
      });
    } finally {
      hydrating = false;
    }
  },
  touch: (connectionId, chat, sessionSig) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const entry = state.entries[key];
    if (entry === undefined) return state;
    // herdr reused the slot for another conversation: its shells and agent
    // terminals are not this chat's. Files the conversation named stay: they
    // are on the computer either way, and reopening one costs a fetch.
    if (entry.sessionSig !== null && sessionSig !== null && entry.sessionSig !== sessionSig) {
      const files = entry.tabs.filter((tab) => tab.kind === 'file');
      const entries = { ...state.entries };
      if (files.length === 0) delete entries[key];
      else {
        entries[key] = {
          ...entry,
          sessionSig,
          tabs: files,
          active: files.some((tab) => tabKey(tab) === entry.active) ? entry.active : CHAT_TAB,
          phases: {},
        };
      }
      return { entries };
    }
    if (entry.sessionSig === null && sessionSig !== null) {
      return { entries: { ...state.entries, [key]: { ...entry, sessionSig, mounted: true } } };
    }
    if (entry.mounted) return state;
    // A restored strip carrying a session waits until that session is confirmed;
    // a strip with no session (a shell-only workspace), or one that is only
    // files, has nothing to wait for.
    if (entry.sessionSig !== null && sessionSig === null && entry.tabs.some((tab) => tab.kind !== 'file')) return state;
    return { entries: { ...state.entries, [key]: { ...entry, mounted: true } } };
  }),
  addShell: (connectionId, chat, sessionSig) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const existing = state.entries[key];
    const usable = existing !== undefined &&
      (existing.mounted || existing.sessionSig === null || existing.sessionSig === sessionSig);
    const entry = usable && existing !== undefined ? existing : freshEntry(connectionId, chat, sessionSig);
    const added = addShellTab(entry.tabs);
    if (added === null) return state;
    const next: ChatTabsEntry = {
      ...entry,
      sessionSig: entry.sessionSig ?? sessionSig,
      mounted: true,
      tabs: added.tabs,
      active: tabKey(added.tab),
    };
    return { entries: { ...state.entries, [key]: next } };
  }),
  openAgent: (connectionId, chat, sessionSig, agent) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const existing = state.entries[key];
    const usable = existing !== undefined &&
      (existing.mounted || existing.sessionSig === null || existing.sessionSig === sessionSig);
    const entry = usable && existing !== undefined ? existing : freshEntry(connectionId, chat, sessionSig);
    const tabs = openAgentTab(entry.tabs, agent);
    const next: ChatTabsEntry = {
      ...entry,
      sessionSig: entry.sessionSig ?? sessionSig,
      mounted: true,
      tabs,
      active: tabKey({ kind: 'agent', paneId: agent.paneId, terminalId: agent.terminalId, label: agent.label }),
    };
    return { entries: { ...state.entries, [key]: next } };
  }),
  openFile: (connectionId, chat, sessionSig, file) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const existing = state.entries[key];
    // A file belongs to the chat, not to the conversation in it: a session
    // rotation (herdr reusing the workspace) keeps these tabs (`touch`).
    const entry = existing ?? freshEntry(connectionId, chat, sessionSig);
    const tabs = openFileTab(entry.tabs, file);
    const next: ChatTabsEntry = {
      ...entry,
      sessionSig: entry.sessionSig ?? sessionSig,
      mounted: true,
      tabs,
      active: tabKey({ kind: 'file', path: file.path, title: file.title }),
    };
    return { entries: { ...state.entries, [key]: next } };
  }),
  select: (connectionId, chat, active) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const entry = state.entries[key];
    if (entry === undefined || entry.active === active) return state;
    if (active !== CHAT_TAB && !entry.tabs.some((tab) => tabKey(tab) === active)) return state;
    return { entries: { ...state.entries, [key]: { ...entry, active } } };
  }),
  close: (connectionId, chat, tab: string) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const entry = state.entries[key];
    if (entry === undefined) return state;
    const tabs = entry.tabs.filter((candidate) => tabKey(candidate) !== tab);
    if (tabs.length === entry.tabs.length) return state;
    const entries = { ...state.entries };
    if (tabs.length === 0) {
      delete entries[key];
      return { entries };
    }
    const phases = { ...entry.phases };
    delete phases[tab];
    entries[key] = {
      ...entry,
      tabs,
      active: tabAfterClose(tab, entry.tabs, entry.active),
      phases,
    };
    return { entries };
  }),
  reportPhase: (connectionId, chat, tab, phase) => set((state) => {
    const key = tabsEntryKey(connectionId, chat);
    const entry = state.entries[key];
    if (entry === undefined || entry.phases[tab] === phase) return state;
    return {
      entries: { ...state.entries, [key]: { ...entry, phases: { ...entry.phases, [tab]: phase } } },
    };
  }),
  forgetConnection: (connectionId) => set((state) => {
    const entries = Object.fromEntries(
      Object.entries(state.entries).filter(([, entry]) => entry.connectionId !== connectionId)
    );
    if (Object.keys(entries).length === Object.keys(state.entries).length) return state;
    return { entries };
  }),
  forgetWorkspace: (connectionId, workspaceId) => set((state) => {
    const entries = Object.fromEntries(
      Object.entries(state.entries).filter(([, entry]) => !(
        entry.connectionId === connectionId &&
        (entry.chat === workspaceId || entry.chat.startsWith(`${workspaceId}/`))
      ))
    );
    if (Object.keys(entries).length === Object.keys(state.entries).length) return state;
    return { entries };
  }),
  reset: () => set({ entries: {} }),
}));

/** Loads every chat's saved tab strip into the store at launch. */
export async function loadChatTabsIntoStore(db: SQLite.SQLiteDatabase): Promise<void> {
  useChatTabs.getState().hydrate(await loadChatTabs(db));
}

/** Keep SQLite in step with every tab change, skipping the launch hydrate. */
export function mirrorChatTabs(db: SQLite.SQLiteDatabase): () => void {
  return useChatTabs.subscribe((next, previous) => {
    if (hydrating || next.entries === previous.entries) return;
    for (const [key, entry] of Object.entries(next.entries)) {
      const before = previous.entries[key];
      if (before !== undefined && sameStored(before, entry)) continue;
      void saveChatTab(db, entry).catch(() => undefined);
    }
    for (const [key, entry] of Object.entries(previous.entries)) {
      if (next.entries[key] !== undefined) continue;
      void deleteChatTab(db, entry.connectionId, entry.chat).catch(() => undefined);
    }
  });
}
