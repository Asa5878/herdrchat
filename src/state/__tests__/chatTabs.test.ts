import type * as SQLite from 'expo-sqlite';

import { loadChatTabs } from '../db';
import { mirrorChatTabs, tabsEntryKey, useChatTabs } from '../chatTabs';

const shellTab = { kind: 'shell' as const, id: 1 };
const agentTab = { kind: 'agent' as const, paneId: 'w6:p1', terminalId: 'term', label: 'Claude' };

beforeEach(() => {
  useChatTabs.getState().reset();
});

it('adds shells per chat, caps only shells, and closes the active one onto its neighbour', () => {
  const store = useChatTabs.getState();
  store.addShell('host', 'w1', 'sig1');
  store.addShell('host', 'w1', 'sig1');
  const entry = () => useChatTabs.getState().entries[tabsEntryKey('host', 'w1')];
  expect(entry()?.tabs).toEqual([{ kind: 'shell', id: 1 }, { kind: 'shell', id: 2 }]);
  expect(entry()?.active).toBe('shell:2');
  expect(entry()?.mounted).toBe(true);
  // Another chat's strip is its own.
  useChatTabs.getState().addShell('host', 'w2', 'sig2');
  expect(useChatTabs.getState().entries[tabsEntryKey('host', 'w2')]?.tabs).toEqual([{ kind: 'shell', id: 1 }]);
  expect(entry()?.tabs).toHaveLength(2);

  // Selecting the chat keeps both shells alive; closing the first active shell falls to the other.
  useChatTabs.getState().select('host', 'w1', 'chat');
  expect(entry()?.active).toBe('chat');
  useChatTabs.getState().select('host', 'w1', 'shell:1');
  useChatTabs.getState().close('host', 'w1', 'shell:1');
  expect(entry()?.tabs).toEqual([{ kind: 'shell', id: 2 }]);
  expect(entry()?.active).toBe('shell:2');
  useChatTabs.getState().close('host', 'w1', 'shell:2');
  expect(entry()).toBeUndefined();
});

it('opens an agent once per pane and brings its existing tab forward', () => {
  useChatTabs.getState().addShell('host', 'w1', 'sig1');
  useChatTabs.getState().openAgent('host', 'w1', 'sig1', agentTab);
  useChatTabs.getState().select('host', 'w1', 'shell:1');
  useChatTabs.getState().openAgent('host', 'w1', 'sig1', { ...agentTab, terminalId: 'term-new' });
  const entry = useChatTabs.getState().entries[tabsEntryKey('host', 'w1')];
  expect(entry?.tabs).toEqual([{ kind: 'shell', id: 1 }, { kind: 'agent', paneId: 'w6:p1', terminalId: 'term-new', label: 'Claude' }]);
  expect(entry?.active).toBe('agent:w6:p1');
});

it('restores a stored strip only once its session is confirmed, and drops it when another session takes the slot', () => {
  useChatTabs.getState().hydrate([{
    connectionId: 'host', chat: 'w1', sessionSig: 'sig1', tabs: [shellTab], active: 'shell:1',
  }]);
  const entry = () => useChatTabs.getState().entries[tabsEntryKey('host', 'w1')];
  expect(entry()?.mounted).toBe(false);
  // Session not known yet: still not shown or mounted.
  useChatTabs.getState().touch('host', 'w1', null);
  expect(entry()?.mounted).toBe(false);
  // The session it was saved for: mounted, ready to open on demand.
  useChatTabs.getState().touch('host', 'w1', 'sig1');
  expect(entry()?.mounted).toBe(true);
  expect(entry()?.active).toBe('shell:1');
  // herdr recycled the slot for another chat: the old tabs go.
  useChatTabs.getState().touch('host', 'w1', 'sig2');
  expect(entry()).toBeUndefined();
});

it('mounts a session-less stored strip at once, and records a signature once the chat reports one', () => {
  useChatTabs.getState().hydrate([{
    connectionId: 'host', chat: 'w1', sessionSig: null, tabs: [shellTab], active: 'chat',
  }]);
  useChatTabs.getState().touch('host', 'w1', null);
  expect(useChatTabs.getState().entries[tabsEntryKey('host', 'w1')]?.mounted).toBe(true);

  useChatTabs.getState().addShell('host', 'w2', null);
  useChatTabs.getState().touch('host', 'w2', 'sig2');
  expect(useChatTabs.getState().entries[tabsEntryKey('host', 'w2')]?.sessionSig).toBe('sig2');
});

it('keeps phases per tab and forgets a workspace or a host without touching its neighbours', () => {
  const store = useChatTabs.getState();
  store.addShell('host', 'w1', 'sig1');
  store.openAgent('host', 'w1/sub:p1', 'sig1', agentTab);
  store.addShell('host', 'w10', 'sig1');
  store.addShell('other', 'w1', 'sig1');
  store.reportPhase('host', 'w1', 'shell:1', 'opening');
  store.reportPhase('host', 'w1', 'shell:1', 'failed');
  expect(useChatTabs.getState().entries[tabsEntryKey('host', 'w1')]?.phases['shell:1']).toBe('failed');

  useChatTabs.getState().forgetWorkspace('host', 'w1');
  expect(Object.keys(useChatTabs.getState().entries).sort()).toEqual([
    tabsEntryKey('host', 'w10'),
    tabsEntryKey('other', 'w1'),
  ]);
  useChatTabs.getState().forgetConnection('host');
  expect(Object.keys(useChatTabs.getState().entries)).toEqual([tabsEntryKey('other', 'w1')]);
});

it('skips rows whose stored tabs cannot be read, and keeps the others', async () => {
  const getAllAsync = jest.fn(async () => [
    { connection_id: 'host', chat_key: 'w1', session_sig: 'sig1', tabs: JSON.stringify([agentTab]), active: 'agent:w6:p1' },
    { connection_id: 'host', chat_key: 'w2', session_sig: '', tabs: '{bad', active: 'chat' },
  ]);
  const db = { getAllAsync } as unknown as SQLite.SQLiteDatabase;
  expect(await loadChatTabs(db)).toEqual([{
    connectionId: 'host', chat: 'w1', sessionSig: 'sig1', tabs: [agentTab], active: 'agent:w6:p1',
  }]);
});

it('writes changed strips to SQLite, deletes removed ones, and skips the launch hydrate', async () => {
  const runAsync = jest.fn(async (..._args: unknown[]) => undefined);
  const db = { runAsync } as unknown as SQLite.SQLiteDatabase;
  const stop = mirrorChatTabs(db);
  try {
    useChatTabs.getState().hydrate([{
      connectionId: 'host', chat: 'w1', sessionSig: 'sig1', tabs: [shellTab], active: 'shell:1',
    }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runAsync).not.toHaveBeenCalled();

    useChatTabs.getState().touch('host', 'w1', 'sig1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Mounting a restored strip changes no stored field, so it writes nothing.
    expect(runAsync).not.toHaveBeenCalled();

    useChatTabs.getState().addShell('host', 'w1', 'sig1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runAsync).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO chat_tabs'), 'host', 'w1', 'sig1', JSON.stringify([shellTab, { kind: 'shell', id: 2 }]), 'shell:2', expect.any(Number));

    runAsync.mockClear();
    useChatTabs.getState().close('host', 'w1', 'shell:2');
    useChatTabs.getState().close('host', 'w1', 'shell:1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runAsync).toHaveBeenCalledWith('DELETE FROM chat_tabs WHERE connection_id = ? AND chat_key = ?', 'host', 'w1');
  } finally {
    stop();
  }
});

it('opens a file as a tab of its own, once per path, and ahead of the chat', () => {
  const store = useChatTabs.getState();
  store.addShell('host', 'w1', 'sig1');
  store.openFile('host', 'w1', 'sig1', { path: '/home/demo/notes/handoff.md', title: 'handoff.md' });
  store.openFile('host', 'w1', 'sig1', { path: '/home/demo/notes/handoff.md', title: 'again.md' });
  const entry = useChatTabs.getState().entries[tabsEntryKey('host', 'w1')];
  expect(entry?.tabs.map((tab) => tab.kind)).toEqual(['shell', 'file']);
  expect(entry?.active).toBe('file:/home/demo/notes/handoff.md');
  // Closing it lands on the tab before it, as any tab does.
  store.close('host', 'w1', 'file:/home/demo/notes/handoff.md');
  expect(useChatTabs.getState().entries[tabsEntryKey('host', 'w1')]?.active).toBe('shell:1');
});

it('keeps file tabs when another session takes the slot, and mounts a file-only strip without one', () => {
  const store = useChatTabs.getState();
  store.hydrate([{
    connectionId: 'host', chat: 'w1', sessionSig: 'sig1',
    tabs: [shellTab, { kind: 'file', path: '/srv/a.md', title: 'a.md' }],
    active: 'file:/srv/a.md',
  }]);
  store.touch('host', 'w1', 'sig1');
  // herdr recycled the slot: the shell goes, the file (which belongs to the
  // chat, not the conversation) stays.
  store.touch('host', 'w1', 'sig2');
  const entry = useChatTabs.getState().entries[tabsEntryKey('host', 'w1')];
  expect(entry?.tabs.map((tab) => tab.kind)).toEqual(['file']);
  expect(entry?.active).toBe('file:/srv/a.md');

  // A strip of files alone has no session to confirm.
  store.hydrate([{ connectionId: 'host', chat: 'w2', sessionSig: 'sig9', tabs: [{ kind: 'file', path: '/srv/b.md', title: 'b.md' }], active: 'file:/srv/b.md' }]);
  store.touch('host', 'w2', null);
  expect(useChatTabs.getState().entries[tabsEntryKey('host', 'w2')]?.mounted).toBe(true);
});
