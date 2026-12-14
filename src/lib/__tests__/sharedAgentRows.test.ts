import { AGENTS } from '@/lib/herdr/agents';
import { type AgentInfo, type Pane } from '@/lib/herdr/models';
import type { ChatSummary, PaneSummary } from '@/lib/chatSummaries';
import type { TerminalPane } from '@/lib/terminal/rows';
import { agentRows } from '@/lib/agentRows';
import { chatListRows } from '@/lib/chatListRows';
import { listChats } from '@/lib/listedChat';
import { rowTitle, terminalContext } from '@/lib/rowText';

/**
 * The shared Agents view, against every agent herdr can report. This is the
 * phone's and the desktop's one table (`AGENTS`): a readable agent is a chat
 * row, anything else is a terminal row, and both are found by the id herdr
 * uses and by the name the row shows. The rest of the Agents behavior (pins,
 * unread, ordinals, grouping) is pinned by the phone's own suite, which now
 * imports these modules through their re-exports.
 */

const KINDS = Object.keys(AGENTS);

const readable = (kind: string): boolean => AGENTS[kind]?.reader !== null;

const agentInfo = (kind: string, overrides: Partial<AgentInfo> = {}): AgentInfo => ({
  agent: kind,
  agentStatus: 'idle',
  cwd: `/srv/${kind}`,
  foregroundCwd: null,
  focused: true,
  paneId: `${kind}:p1`,
  tabId: `${kind}:t1`,
  terminalId: `term_${kind}`,
  workspaceId: kind,
  agentSession: { agent: kind, kind: 'id', source: `test:${kind}`, value: `${kind}-session` },
  stateChangeSeq: 1,
  completionSeq: null,
  inputPending: false,
  name: null,
  title: `${AGENTS[kind]?.name ?? kind} topic`,
  ...overrides,
});

const shellPane = (kind: string): TerminalPane => {
  const pane: Pane = {
    paneId: `${kind}:p1`,
    workspaceId: kind,
    tabId: `${kind}:t1`,
    terminalId: `term_${kind}`,
    agent: kind,
    agentStatus: 'idle',
    cwd: `/srv/${kind}`,
    foregroundCwd: null,
    focused: false,
    title: null,
  };
  return { paneId: pane.paneId, pane, processName: null };
};

const paneOf = (agent: AgentInfo): PaneSummary => ({
  paneId: agent.paneId,
  agent,
  sessionSig: `sig-${agent.agent}`,
  preview: { text: 'reply', timestamp: 10, fromUser: false },
  status: agent.agentStatus,
  sessionTitle: agent.title,
  agentName: agent.name,
});

const summaryOf = (kind: string, overrides: Partial<ChatSummary> = {}): ChatSummary => {
  const agent = agentInfo(kind);
  return {
    workspaceId: kind,
    // herdr names a workspace after its folder; a label naming none of them
    // would be a person's name and title the row over the session.
    title: kind,
    number: 1,
    status: 'idle',
    agents: [agent],
    panes: readable(kind) ? [paneOf(agent)] : [],
    shellPanes: readable(kind) ? [] : [shellPane(kind)],
    tabs: [],
    layouts: [],
    activeTabId: null,
    tabCount: 1,
    paneCount: 1,
    preview: readable(kind) ? paneOf(agent).preview : null,
    sessionSig: readable(kind) ? `sig-${kind}` : null,
    restoreError: null,
    sessionTitle: readable(kind) ? agent.title : null,
    agentName: null,
    ...overrides,
  };
};

const listedOf = (kind: string): ReturnType<typeof listChats> => listChats([summaryOf(kind)], 'mac', null);

const doneKeys = (rows: ReturnType<typeof chatListRows>): string[] =>
  rows.flatMap((row) =>
    row.kind === 'chat' || row.kind === 'pane' ? [row.summary.workspaceId]
      : row.kind === 'terminal' ? [`terminal:${row.terminal.paneId}`]
        : []);

describe.each(KINDS)('agent %s', (kind) => {
  const spec = AGENTS[kind];
  const chat = readable(kind);

  it('is an agent row exactly when the app has a reader for it', () => {
    expect(agentRows(listedOf(kind)).map((row) => row.chatKey)).toEqual(chat ? [kind] : []);
  });

  it('is titled by the name its row shows', () => {
    if (chat) {
      expect(rowTitle(agentRows(listedOf(kind))[0]!)).toBe(`${spec?.name ?? kind} topic`);
    } else {
      // No reader: a terminal row, named by the agent herdr detected.
      expect(terminalContext(shellPane(kind).pane, null)).toBe(`${spec?.name ?? kind} · srv/${kind}`);
    }
  });

  it('is found by the id herdr reports for it', () => {
    expect(doneKeys(chatListRows('agents', listedOf(kind), kind, new Map(), true))).toContain(
      chat ? kind : `terminal:${kind}:p1`
    );
  });

  it('is found by the name the row shows', () => {
    expect(doneKeys(chatListRows('agents', listedOf(kind), spec?.name ?? kind, new Map(), true))).toContain(
      chat ? kind : `terminal:${kind}:p1`
    );
  });
});

// Restart and pane reuse: the two ways a row stops being the conversation it
// was, and the cases the phone and the desktop must agree on.
describe('a row across a restart and a reused pane', () => {
  const workspace = (agents: AgentInfo[], restoreError: string | null = null): ChatSummary => ({
    workspaceId: 'w6',
    title: 'api',
    number: 1,
    status: 'idle',
    agents,
    panes: agents.filter((agent) => agent.agent !== null).map(paneOf),
    preview: null,
    sessionSig: agents.map((agent) => agent.agentSession?.value ?? '').filter(Boolean).join(',') || null,
    shellPanes: [],
    tabs: [],
    layouts: [],
    activeTabId: null,
    tabCount: 1,
    paneCount: 1,
    restoreError,
    sessionTitle: null,
    agentName: null,
  });

  it('keeps a workspace whose agent failed to restore', () => {
    const lost = workspace([], 'Session file missing.');
    expect(agentRows(listChats([lost], 'gimel', null)).map((row) => [row.chatKey, row.pane, row.restoreError]))
      .toEqual([['w6', null, 'Session file missing.']]);
  });

  it('carries the new session when a pane is reused, so the row is not the old chat', () => {
    const old = agentInfo('claude', { workspaceId: 'w6', paneId: 'w6:p1', agentSession: { agent: 'claude', kind: 'id', source: 'test', value: 'old-session' } });
    const reused = agentInfo('claude', { workspaceId: 'w6', paneId: 'w6:p1', title: null, agentSession: { agent: 'claude', kind: 'id', source: 'test', value: 'new-session' } });
    const [before] = agentRows(listChats([workspace([old])], 'gimel', null));
    const [after] = agentRows(listChats([workspace([reused])], 'gimel', null));
    expect(before?.sessionSig).toBe('old-session');
    expect(after?.sessionSig).toBe('new-session');
    expect(after?.sessionSig).not.toBe(before?.sessionSig);
  });
});
