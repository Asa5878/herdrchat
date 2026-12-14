import type { AgentInfo, Pane } from '@/lib/herdr/models';
import type { ChatSummary, PaneSummary } from '@/lib/chatSummaries';
import type { TerminalPane } from '@/lib/terminal/rows';
import { isAgentRow } from '@/lib/agentRows';
import { chatListRows } from '@/lib/chatListRows';
import { DOING_GRACE_MS, RECENT_CHAT_LIMIT } from '@/lib/chatGroups';
import { listChats } from '@/lib/listedChat';
import { DEFAULT_LIST_MODE } from '@/lib/listModes';
import type { ListItemWithTerminals } from '@/lib/terminal/listRows';

/**
 * The shared list contract the phone and the desktop both build on: one input
 * produces one set of rows. Grouping, terminals and the Working window are
 * pinned by the phone's own suites (`features/chats`, `features/terminal`),
 * whose imports now re-export these modules; this file pins only the shared
 * cross-view answer plus the defaults and the one behavior that must not
 * drift (a blocked chat is in Needs you and can also be in Recently).
 */

const agentIn = (workspaceId: string, paneId: string, agent: string | null, cwd: string, title: string | null = null, status: AgentInfo['agentStatus'] = 'idle'): AgentInfo => ({
  agent,
  agentStatus: status,
  cwd,
  foregroundCwd: null,
  focused: false,
  paneId,
  tabId: `${workspaceId}:t1`,
  terminalId: `term_${paneId}`,
  workspaceId,
  agentSession: agent === null ? null : { agent, kind: 'id', source: 'test', value: `${paneId}-session` },
  stateChangeSeq: null,
  completionSeq: null,
  inputPending: false,
  name: null,
  title,
});

const paneOf = (agent: AgentInfo): PaneSummary => ({
  paneId: agent.paneId,
  agent,
  sessionSig: `sig-${agent.paneId}`,
  preview: null,
  status: agent.agentStatus,
  sessionTitle: agent.title,
  agentName: agent.name,
});

const chat = (workspaceId: string, status: ChatSummary['status'], agents: AgentInfo[] = []): ChatSummary => {
  const conversational = agents.filter((agent) => agent.agent !== null);
  const titled = conversational.length === 1 ? conversational[0] : undefined;
  return {
    workspaceId,
    title: workspaceId,
    number: 1,
    status,
    agents,
    panes: conversational.map(paneOf),
    preview: null,
    sessionSig: conversational.length > 0 ? conversational.map((agent) => `sig-${agent.paneId}`).join(',') : null,
    shellPanes: [],
    tabs: [],
    layouts: [],
    activeTabId: null,
    tabCount: 0,
    paneCount: 0,
    restoreError: null,
    sessionTitle: titled?.title ?? null,
    agentName: titled?.name ?? null,
  };
};

const chatKeys = (rows: readonly ListItemWithTerminals[]): string[] =>
  rows.flatMap((row) => row.kind === 'chat' && isAgentRow(row.summary) ? [row.summary.chatKey] : []);

const shape = (rows: readonly ListItemWithTerminals[]): string[] => rows.map((row) =>
  row.kind === 'group' ? `group:${row.id}:${row.count}`
    : row.kind === 'chat' ? `chat:${row.summary.workspaceId}`
      : row.kind === 'pane' ? `pane:${row.pane.paneId}`
        : row.kind === 'tab' ? `tab:${row.tabId}`
          : `terminal:${row.terminal.paneId}`);

describe('the same input, one answer', () => {
  const solo = chat('solo', 'idle', [agentIn('solo', 'solo:p1', 'claude', '/srv/solo', 'Solo topic')]);
  const pair = chat('pair', 'working', [
    agentIn('pair', 'pair:p1', 'claude', '/srv/pair', 'First topic'),
    agentIn('pair', 'pair:p2', 'codex', '/srv/pair/web', 'Second topic', 'working'),
  ]);
  const listed = listChats([solo, pair], 'mac', null);

  it('draws one card per workspace in Spaces, one row per agent in Agents', () => {
    expect(shape(chatListRows('spaces', listed, '', new Map(), true))).toEqual([
      'group:working:1', 'chat:pair', 'pane:pair:p1', 'pane:pair:p2',
      'group:idle:1', 'chat:solo',
    ]);
    // pair:p2 is working, so Doing lists it; the rest have a session id and
    // fall to Recently, exactly as on the phone.
    expect(chatKeys(chatListRows('agents', listed, '', new Map(), true)))
      .toEqual(['pair/pair:p2', 'solo', 'pair/pair:p1']);
  });

  it('counts the workspace once and each agent once', () => {
    expect(chatListRows('spaces', listed, '', new Map(), true).filter((row) => row.kind === 'chat')).toHaveLength(2);
    expect(chatListRows('agents', listed, '', new Map(), true).filter((row) => row.kind === 'chat')).toHaveLength(3);
  });

  it('finds the same chats by title, folder or provider in both views', () => {
    for (const mode of ['spaces', 'agents'] as const) {
      expect(shape(chatListRows(mode, listed, 'second topic', new Map(), true))).toContain('chat:pair');
      expect(chatListRows(mode, listed, 'nowhere', new Map(), true)).toEqual([]);
    }
  });
});

// The phone's existing behavior, kept deliberately: a blocked conversation is
// in Needs you and, because it has a line to show, also in Recently.
it('lists a blocked chat in Needs you and in Recently', () => {
  const blocked = {
    ...chat('approval', 'blocked', [agentIn('approval', 'approval:p1', 'claude', '/a', 'Approve deploy', 'blocked')]),
    preview: { text: 'waiting', timestamp: 500, fromUser: false },
  };
  const rows = chatListRows('agents', listChats([blocked], 'mac', null), '', new Map(), true, Date.UTC(2026, 11, 14));
  expect(shape(rows)).toContain('group:needs-you:1');
  expect(shape(rows)).toContain('group:recently:1');
  expect(shape(rows).filter((id) => id === 'chat:approval')).toHaveLength(2);
});

it('keeps a workspace whose agent failed to restore as a row of its own', () => {
  const lost = { ...chat('lost', 'unknown'), restoreError: 'Session file missing.' };
  expect(shape(chatListRows('agents', listChats([lost], 'mac', null), '', new Map(), true))).toEqual([
    'group:idle:1', 'chat:lost',
  ]);
});

it('lists an agent with no reader as a standalone terminal row in Agents', () => {
  const shell: TerminalPane = {
    paneId: 'w9:p1',
    processName: null,
    pane: {
      paneId: 'w9:p1', workspaceId: 'w9', tabId: 'w9:t1', terminalId: 'term_w9:p1',
      agent: 'opencode', agentStatus: 'idle', cwd: '/srv/logs', foregroundCwd: null,
      focused: false, title: null,
    } as Pane,
  };
  const summary = { ...chat('w9', 'idle'), shellPanes: [shell] };
  expect(shape(chatListRows('agents', listChats([summary], 'mac', null), '', new Map(), true)))
    .toEqual(['group:idle:1', 'terminal:w9:p1']);
});

it('keeps the documented defaults: Spaces, two hours, twenty recent', () => {
  expect(DEFAULT_LIST_MODE).toBe('spaces');
  expect(DOING_GRACE_MS).toBe(2 * 60 * 60 * 1000);
  expect(RECENT_CHAT_LIMIT).toBe(20);
});
