import { activityStamp, observeOne, type ChatActivityRecord } from '@/lib/chatActivity';
import type { CachedPreview } from '@/lib/chatSummaries';
import { decodeAgentInfo, decodeAgentSessionRef, type AgentInfo } from '@/lib/herdr/models';
import { dropStalePreviews } from '@/lib/previews';

/**
 * The observation rule behind Doing and a row's last line, called directly.
 * The phone's store test drives it through `useChatActivity` and the preview
 * sweep through `useWorkspaces`; this pins the pure API the desktop also uses:
 * a finish survives a restart and later polls, and a replaced session drops
 * the previous conversation's title and line.
 */

const claude = (overrides: Record<string, unknown> = {}): AgentInfo => decodeAgentInfo({
  agent: 'claude',
  agent_status: 'working',
  cwd: '/project',
  pane_id: 'w1:p1',
  workspace_id: 'w1',
  agent_session: { kind: 'id', value: 's1' },
  state_change_seq: 1,
  ...overrides,
});

const reply = (text: string, timestamp: number) => ({
  sessionSig: 's1',
  preview: { text, timestamp },
});

const record = (overrides: Partial<ChatActivityRecord> = {}): ChatActivityRecord => ({
  connectionId: 'mac',
  workspaceId: 'w1',
  paneId: 'w1:p1',
  sessionSig: 's1',
  activityAt: 1000,
  completedAt: null,
  status: 'working',
  completionSeq: null,
  activityStamp: activityStamp(claude()),
  title: null,
  lastMessage: null,
  ...overrides,
});

describe('observeOne', () => {
  it('starts a conversation with the observation time and no completion', () => {
    expect(observeOne('mac', claude(), undefined, undefined, 5000)).toMatchObject({
      connectionId: 'mac', workspaceId: 'w1', paneId: 'w1:p1', sessionSig: 's1',
      activityAt: 5000, completedAt: null, status: 'working',
    });
  });

  it('keeps the first time until the state changes', () => {
    const first = observeOne('mac', claude(), undefined, undefined, 1000);
    expect(observeOne('mac', claude(), first, undefined, 2000).activityAt).toBe(1000);
    expect(observeOne('mac', claude({ agent_status: 'idle' }), first, undefined, 2000).activityAt).toBe(2000);
  });

  it('records a finish when working becomes idle, at the reply time when it is newer', () => {
    const working = observeOne('mac', claude(), undefined, undefined, 1000);
    expect(observeOne('mac', claude({ agent_status: 'idle' }), working, undefined, 2000).completedAt).toBe(2000);
    expect(observeOne('mac', claude({ agent_status: 'idle' }), working, reply('done', 1500), 2000).completedAt).toBe(1500);
    expect(observeOne('mac', claude({ agent_status: 'idle' }), working, reply('done', 900), 2000).completedAt).toBe(2000);
  });

  it('keeps a finish across later polls and does not move it', () => {
    const working = observeOne('mac', claude(), undefined, undefined, 1000);
    const idle = observeOne('mac', claude({ agent_status: 'idle' }), working, undefined, 2000);
    const later = observeOne('mac', claude({ agent_status: 'idle', state_change_seq: 2 }), idle, undefined, 9000);
    expect(later.completedAt).toBe(2000);
  });

  it('does not treat an already-finished state as a new finish until the sequence advances', () => {
    const finished = { ...claude({ agent_status: 'idle', completion_seq: 12 }), agentStatus: 'done' as const };
    const first = observeOne('mac', finished, undefined, undefined, 1000);
    expect(first.completedAt).toBeNull();
    const advanced = observeOne('mac', { ...finished, stateChangeSeq: 14, completionSeq: 14 }, first, undefined, 3000);
    expect(advanced.completedAt).toBe(3000);
  });

  it('keeps the title and line an empty poll could not read', () => {
    const first = observeOne('mac', { ...claude(), title: 'Fix the toolbar' }, undefined, reply('Updated the buttons', 500), 1000);
    expect(first).toMatchObject({ title: 'Fix the toolbar', lastMessage: 'Updated the buttons' });
    const empty = observeOne('mac', claude({ state_change_seq: 2 }), first, undefined, 2000);
    expect(empty).toMatchObject({ title: 'Fix the toolbar', lastMessage: 'Updated the buttons' });
  });

  it('clears the title and line when the session is replaced in the same pane', () => {
    const first = observeOne('mac', { ...claude(), title: 'Old topic' }, undefined, reply('old line', 500), 1000);
    const replaced = { ...claude({ agent_session: { kind: 'id', value: 's2' } }), title: null };
    expect(observeOne('mac', replaced, first, reply('old line', 500), 2000)).toMatchObject({
      sessionSig: 's2', title: null, lastMessage: null,
    });
  });

  it('keeps a Codex signature while its session id is briefly absent', () => {
    const codex = decodeAgentInfo({
      agent: 'codex', agent_status: 'working', workspace_id: 'w1', pane_id: 'w1:p1',
      terminal_title_stripped: 'Live Codex topic | project',
    });
    const previous = record({ sessionSig: 'codex:original', title: 'Saved topic', lastMessage: 'Saved reply' });
    expect(observeOne('mac', codex, previous, undefined, 3000)).toMatchObject({
      sessionSig: 'codex:original', title: 'Live Codex topic', lastMessage: 'Saved reply',
    });
    const replaced = { ...codex, title: null, agentSession: decodeAgentSessionRef({ kind: 'id', value: 'replacement' }) };
    expect(observeOne('mac', replaced, previous, undefined, 4000)).toMatchObject({ title: null, lastMessage: null });
  });

  it('returns the previous object when nothing changed', () => {
    const first = observeOne('mac', claude(), undefined, undefined, 1000);
    expect(observeOne('mac', claude(), first, undefined, 2000)).toBe(first);
  });

  it('stamps observable state, not an unrelated field', () => {
    expect(activityStamp(claude({ cwd: '/other' }))).toBe(activityStamp(claude()));
    expect(activityStamp(claude({ agent_status: 'blocked' }))).not.toBe(activityStamp(claude()));
    expect(activityStamp({ ...claude(), inputPending: true })).not.toBe(activityStamp(claude()));
  });
});

it('drops a preview for a pane that left or whose session changed', () => {
  const cache = new Map<string, CachedPreview>([
    ['w1:p1', { sessionSig: 's1', preview: { text: 'keep', timestamp: 1, fromUser: false } }],
    ['w1:p2', { sessionSig: 'old', preview: { text: 'drop', timestamp: 2, fromUser: false } }],
    ['w1:p9', { sessionSig: 'gone', preview: { text: 'drop', timestamp: 3, fromUser: false } }],
  ]);
  dropStalePreviews([
    claude({ pane_id: 'w1:p1' }),
    claude({ pane_id: 'w1:p2', agent_session: { kind: 'id', value: 'new' } }),
  ], cache);
  expect([...cache.keys()]).toEqual(['w1:p1']);
});
