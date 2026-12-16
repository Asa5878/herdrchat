import {
  CHAT_TAB,
  addShellTab,
  canAddShell,
  MAX_SHELLS,
  nextShellId,
  openAgentTab,
  openFileTab,
  parseStoredTabs,
  shellLabel,
  storedActive,
  tabAfterClose,
  tabKey,
  tabLabel,
  tabTestId,
  type TerminalTab,
} from '../shellTabs';

const shell = (id: number): TerminalTab => ({ kind: 'shell', id });
const claude = (paneId = 'w6:p1'): TerminalTab => ({ kind: 'agent', paneId, terminalId: 'term', label: 'Claude' });
const file = (path = '/home/demo/notes/handoff.md'): TerminalTab => ({
  kind: 'file', path, title: path.slice(path.lastIndexOf('/') + 1),
});

it('names the first shell once and the rest by the number they were opened with', () => {
  expect(shellLabel(1)).toBe('shell');
  expect(shellLabel(2)).toBe('shell 2');
  // Closing `shell` never renames a live one.
  expect(nextShellId([shell(2), shell(3), claude()])).toBe(4);
  expect(nextShellId([claude()])).toBe(1);
});

it('counts only shells toward the cap, so agents do not take a shell slot', () => {
  const tabs = [shell(1), shell(2), shell(3), claude('w6:p1'), claude('w6:p2')];
  expect(canAddShell(tabs)).toBe(true);
  expect(canAddShell([...tabs, shell(4)])).toBe(false);
  expect(addShellTab([shell(1), shell(2), shell(3), claude()]))?.toMatchObject({ tab: { kind: 'shell', id: 4 } });
  expect(addShellTab([shell(1), shell(2), shell(3), shell(4)])).toBeNull();
  expect(MAX_SHELLS).toBe(4);
});

it('opens an agent as one tab per pane, reusing it rather than duplicating the first', () => {
  const once = openAgentTab([], { paneId: 'w6:p1', terminalId: 'term-1', label: 'Claude' });
  expect(once).toEqual([{ kind: 'agent', paneId: 'w6:p1', terminalId: 'term-1', label: 'Claude' }]);
  const twice = openAgentTab(once, { paneId: 'w6:p1', terminalId: 'term-2', label: 'Claude Code' });
  expect(twice).toHaveLength(1);
  expect(twice[0]).toMatchObject({ paneId: 'w6:p1', terminalId: 'term-2', label: 'Claude Code' });
  const other = openAgentTab(twice, { paneId: 'w6:p2', terminalId: 'term-3', label: 'Codex' });
  expect(other.map(tabKey)).toEqual(['agent:w6:p1', 'agent:w6:p2']);
  // Agent tabs stay after shells, as they were opened.
  expect(openAgentTab([shell(1)], { paneId: 'w6:p1', terminalId: null, label: 'Claude' }).map(tabKey))
    .toEqual(['shell:1', 'agent:w6:p1']);
});

it('keys and labels tabs, with safe test ids for shells and agents', () => {
  expect(tabKey(shell(2))).toBe('shell:2');
  expect(tabKey(claude('w6:p1'))).toBe('agent:w6:p1');
  expect(tabLabel(shell(2))).toBe('shell 2');
  expect(tabLabel(claude())).toBe('Claude');
  expect(tabTestId(shell(1), 'tab')).toBe('shell-tab-1');
  expect(tabTestId(shell(1), 'pane')).toBe('shell-pane-1');
  expect(tabTestId(claude('w6:p1'), 'tab')).toBe('agent-tab-w6-p1');
  expect(tabTestId(claude('w6:p1'), 'terminal')).toBe('agent-terminal-w6-p1');
});

it('leaves the reader on the tab before a closed one, else the one after, else the chat', () => {
  const tabs = [shell(1), claude('w6:p1'), shell(3)];
  const shell1 = tabKey(tabs[0]!);
  const agent = tabKey(tabs[1]!);
  const shell3 = tabKey(tabs[2]!);
  // Closing a tab that is not on screen changes nothing.
  expect(tabAfterClose(agent, tabs, shell1)).toBe(shell1);
  expect(tabAfterClose(agent, tabs, CHAT_TAB)).toBe(CHAT_TAB);
  // The one before it, then the one after it.
  expect(tabAfterClose(agent, tabs, agent)).toBe(shell1);
  expect(tabAfterClose(shell1, tabs, shell1)).toBe(agent);
  expect(tabAfterClose(shell3, tabs, shell3)).toBe(agent);
  expect(tabAfterClose(shell1, [shell(1)], shell1)).toBe(CHAT_TAB);
});

it('reads a stored strip safely, dropping corrupt tabs and falling back to the chat', () => {
  const tabs = [shell(1), claude('w6:p1')];
  expect(parseStoredTabs(JSON.stringify(tabs))).toEqual(tabs);
  expect(parseStoredTabs('{not json')).toBeNull();
  expect(parseStoredTabs('{"tabs": "nope"}')).toBeNull();
  expect(parseStoredTabs(JSON.stringify([
    shell(2), { kind: 'shell', id: 0 }, { kind: 'agent', paneId: '', terminalId: null, label: 'X' }, { kind: 'unknown' }, shell(2),
  ]))).toEqual([shell(2)]);
  expect(storedActive('agent:w6:p1', tabs)).toBe('agent:w6:p1');
  expect(storedActive('shell:9', tabs)).toBe(CHAT_TAB);
  expect(storedActive(CHAT_TAB, tabs)).toBe(CHAT_TAB);
});

it('opens a file once per path, however many times the conversation names it', () => {
  const opened = openFileTab([shell(1)], { path: '/home/demo/notes/handoff.md', title: 'handoff.md' });
  expect(opened.map(tabKey)).toEqual(['shell:1', 'file:/home/demo/notes/handoff.md']);
  // The same file again is the same tab, and keeps its first title.
  const again = openFileTab(opened, { path: '/home/demo/notes/handoff.md', title: 'other.md' });
  expect(again.map(tabKey)).toEqual(opened.map(tabKey));
  expect(tabLabel(again[1]!)).toBe('handoff.md');
  // Another path is another tab.
  expect(openFileTab(opened, { path: '/srv/a.png', title: 'a.png' }).map(tabKey))
    .toEqual(['shell:1', 'file:/home/demo/notes/handoff.md', 'file:/srv/a.png']);
});

it('keys a file tab by its path, with a test id from its name', () => {
  expect(tabKey(file())).toBe('file:/home/demo/notes/handoff.md');
  expect(tabLabel(file())).toBe('handoff.md');
  expect(tabTestId(file(), 'tab')).toBe('file-tab-handoff-md');
  expect(tabTestId(file('/srv/a b.png'), 'pane')).toBe('file-pane-a-b-png');
});

it('restores file tabs, and refuses a stored one without an absolute path', () => {
  const tabs = [shell(1), file()];
  expect(parseStoredTabs(JSON.stringify(tabs))).toEqual(tabs);
  expect(parseStoredTabs(JSON.stringify([{ kind: 'file', path: 'notes.md', title: 'x' }]))).toEqual([]);
  // A title missing from an older row is the file's own name.
  expect(parseStoredTabs(JSON.stringify([{ kind: 'file', path: '/srv/a.md' }]))).toEqual([
    { kind: 'file', path: '/srv/a.md', title: 'a.md' },
  ]);
  expect(storedActive('file:/home/demo/notes/handoff.md', tabs)).toBe('file:/home/demo/notes/handoff.md');
});
