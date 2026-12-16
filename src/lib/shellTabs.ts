/**
 * The tabs a chat carries: login shells on the computer the chat is on, the
 * terminals of its agents, and files from that computer opened from the
 * conversation. All of them live inside the chat instead of as screens of
 * their own.
 *
 * A shell tab is named once and keeps its name: closing `shell` leaves
 * `shell 2` called that, as a terminal's own tabs do, rather than renumbering
 * a live shell the person is reading. An agent is one tab per pane, and a file
 * one tab per path: opening it again brings that tab forward.
 */

/** One tab: a login shell, one agent's pane, or a file from the computer. */
export type TerminalTab =
  | { kind: 'shell'; id: number }
  | { kind: 'agent'; paneId: string; terminalId: string | null; label: string }
  | { kind: 'file'; path: string; title: string };

/** The chat itself, in the tab strip. Every terminal tab is keyed (`tabKey`). */
export const CHAT_TAB = 'chat';

/** Beyond this the row stops being readable beside the chat's own status line. */
export const MAX_SHELLS = 4;

export function shellLabel(id: number): string {
  return id === 1 ? 'shell' : `shell ${id}`;
}

/** The next shell's id: one past the highest shell this chat has handed out. */
export function nextShellId(tabs: readonly TerminalTab[]): number {
  return tabs.reduce((highest, tab) => tab.kind === 'shell' ? Math.max(highest, tab.id) : highest, 0) + 1;
}

export function canAddShell(tabs: readonly TerminalTab[]): boolean {
  return tabs.filter((tab) => tab.kind === 'shell').length < MAX_SHELLS;
}

/** A tab's stable key within its chat: `shell:1`, `agent:w6:p1`, `file:/srv/a.md`. */
export function tabKey(tab: TerminalTab): string {
  if (tab.kind === 'shell') return `shell:${tab.id}`;
  return tab.kind === 'agent' ? `agent:${tab.paneId}` : `file:${tab.path}`;
}

export function tabLabel(tab: TerminalTab): string {
  if (tab.kind === 'shell') return shellLabel(tab.id);
  return tab.kind === 'agent' ? tab.label : tab.title;
}

/** The safe id suffix for a tab's test ids: `1`, `w6-p1`, or `notes-md`. */
export function tabSlug(tab: TerminalTab): string {
  if (tab.kind === 'shell') return String(tab.id);
  if (tab.kind === 'agent') return tab.paneId.replace(/[^a-zA-Z0-9_-]/g, '-');
  const name = tab.path.slice(tab.path.lastIndexOf('/') + 1);
  return name.replace(/[^a-zA-Z0-9_-]/g, '-') || 'file';
}

/** A tab's view, tab, terminal, message or action test id, as the tests and flows address it. */
export function tabTestId(tab: TerminalTab, part: 'view' | 'pane' | 'tab' | 'terminal' | 'message' | 'reconnect' | 'takeover'): string {
  return `${tab.kind}-${part}-${tabSlug(tab)}`;
}

/** The next shell tab, or null at the cap. */
export function addShellTab(tabs: readonly TerminalTab[]): { tabs: TerminalTab[]; tab: TerminalTab } | null {
  if (!canAddShell(tabs)) return null;
  const tab: TerminalTab = { kind: 'shell', id: nextShellId(tabs) };
  return { tabs: [...tabs, tab], tab };
}

/** Opens an agent's tab, or updates and reuses the one this pane already has. */
export function openAgentTab(
  tabs: readonly TerminalTab[],
  agent: { paneId: string; terminalId: string | null; label: string }
): TerminalTab[] {
  const existing = tabs.some((tab) => tab.kind === 'agent' && tab.paneId === agent.paneId);
  if (!existing) return [...tabs, { kind: 'agent', ...agent }];
  return tabs.map((tab) => (tab.kind === 'agent' && tab.paneId === agent.paneId
    ? { ...tab, terminalId: agent.terminalId, label: agent.label }
    : tab));
}

/**
 * Opens a file's tab, or brings forward the one this path already has. A file
 * is the same file whichever line of the conversation named it, so the first
 * title it was opened with stays.
 */
export function openFileTab(
  tabs: readonly TerminalTab[],
  file: { path: string; title: string }
): TerminalTab[] {
  if (tabs.some((tab) => tab.kind === 'file' && tab.path === file.path)) return tabs.slice();
  return [...tabs, { kind: 'file', path: file.path, title: file.title }];
}

/**
 * What is on screen once `closedKey` is gone: the tab before it, else after
 * it, else the chat. `tabsBefore` is the list in order before the close.
 */
export function tabAfterClose(closedKey: string, tabsBefore: readonly TerminalTab[], active: string): string {
  if (active !== closedKey) return active;
  const index = tabsBefore.findIndex((tab) => tabKey(tab) === closedKey);
  const remaining = tabsBefore.filter((tab) => tabKey(tab) !== closedKey);
  const before = index > 0 ? remaining[index - 1] : undefined;
  if (before !== undefined) return tabKey(before);
  const after = index >= 0 ? remaining[index] : undefined;
  return after !== undefined ? tabKey(after) : CHAT_TAB;
}

/**
 * The tabs a stored `chat_tabs` row held, checked before they are trusted: a
 * corrupt or older value opens no tabs rather than throwing in the chat.
 */
export function parseStoredTabs(json: string): TerminalTab[] | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(value)) return null;
  const tabs: TerminalTab[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const tab = parseTab(entry);
    if (tab === null || seen.has(tabKey(tab))) continue;
    seen.add(tabKey(tab));
    tabs.push(tab);
  }
  return tabs;
}

/** The stored active slot, or the chat when it no longer names one of `tabs`. */
export function storedActive(active: string, tabs: readonly TerminalTab[]): string {
  if (active === CHAT_TAB) return CHAT_TAB;
  return tabs.some((tab) => tabKey(tab) === active) ? active : CHAT_TAB;
}

function parseTab(value: unknown): TerminalTab | null {
  if (typeof value !== 'object' || value === null) return null;
  const tab = value as Record<string, unknown>;
  if (tab.kind === 'shell') {
    return typeof tab.id === 'number' && Number.isInteger(tab.id) && tab.id >= 1
      ? { kind: 'shell', id: tab.id }
      : null;
  }
  if (tab.kind === 'agent' && typeof tab.paneId === 'string' && tab.paneId !== '' && typeof tab.label === 'string') {
    const terminalId = tab.terminalId === null || typeof tab.terminalId === 'string' ? tab.terminalId : null;
    return { kind: 'agent', paneId: tab.paneId, terminalId, label: tab.label };
  }
  if (tab.kind === 'file' && typeof tab.path === 'string' && tab.path.startsWith('/')) {
    const title = typeof tab.title === 'string' && tab.title !== ''
      ? tab.title
      : tab.path.slice(tab.path.lastIndexOf('/') + 1);
    return { kind: 'file', path: tab.path, title };
  }
  return null;
}
