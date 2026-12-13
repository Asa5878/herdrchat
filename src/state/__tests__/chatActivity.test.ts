import type * as SQLite from 'expo-sqlite';

import { decodeAgentInfo, decodeAgentSessionRef } from '@/lib/herdr/models';
import {
  activityStamp,
  loadChatActivities,
  mirrorChatActivity,
  useChatActivity,
} from '../chatActivity';
import {
  loadChatActivity,
  saveChatActivity,
  type StoredChatActivity,
} from '../db';

const agent = (status: 'working' | 'idle', seq: number, completionSeq: number | null = null) =>
  decodeAgentInfo({
    agent: 'claude',
    agent_status: status,
    cwd: '/project',
    pane_id: 'w1:p1',
    workspace_id: 'w1',
    agent_session: { kind: 'id', value: 'session' },
    state_change_seq: seq,
    completion_seq: completionSeq,
  });

const stored: StoredChatActivity = {
  connectionId: 'mac',
  workspaceId: 'w1',
  paneId: 'w1:p1',
  sessionSig: 'session',
  activityAt: 2000,
  completedAt: 2000,
  status: 'idle',
  completionSeq: null,
  activityStamp: activityStamp(agent('idle', 2)),
  title: 'Saved topic',
  lastMessage: 'Saved reply',
};

beforeEach(() => useChatActivity.setState({ byPane: new Map(), hydrated: false }));

it('retains the last usable text on an empty poll and clears it on session replacement', () => {
  const working = { ...agent('working', 1), title: 'Fix the toolbar' };
  const previews = new Map([[working.paneId, {
    sessionSig: 'session',
    preview: { text: 'Updated the buttons', timestamp: 500 },
  }]]);
  useChatActivity.getState().observe('mac', [working], previews, 1000);
  const empty = useChatActivity.getState().observe('mac', [agent('working', 2)], new Map(), 2000);
  expect(empty.get(working.paneId)).toMatchObject({
    title: 'Fix the toolbar',
    lastMessage: 'Updated the buttons',
  });
  const replacement = { ...agent('working', 3), agentSession: decodeAgentSessionRef({ kind: 'id', value: 'new-session' }) };
  const replaced = useChatActivity.getState().observe('mac', [replacement], previews, 3000);
  expect(replaced.get(working.paneId)).toMatchObject({ title: null, lastMessage: null });
});

it('restores a finish after the app restarts and does not move it on a later poll', () => {
  useChatActivity.getState().hydrate([stored]);
  const result = useChatActivity.getState().observe('mac', [agent('idle', 2)], new Map(), 9000);
  expect(result.get('w1:p1')).toMatchObject({ completedAt: 2000, activityAt: 2000 });
});

it('uses the Codex terminal title and keeps the prior message while the session id is absent', () => {
  const codex = decodeAgentInfo({
    agent: 'codex',
    agent_status: 'working',
    workspace_id: stored.workspaceId,
    pane_id: stored.paneId,
    terminal_title_stripped: 'Live Codex topic | project',
  });
  useChatActivity.getState().hydrate([{ ...stored, sessionSig: 'codex:original-session' }]);
  const missing = useChatActivity.getState().observe('mac', [codex], new Map(), 3000);
  expect(missing.get(codex.paneId)).toMatchObject({
    title: 'Live Codex topic', lastMessage: 'Saved reply',
  });
  const next = { ...codex, title: null, agentSession: decodeAgentSessionRef({ kind: 'id', value: 'replacement' }) };
  const replaced = useChatActivity.getState().observe('mac', [next], new Map(), 4000);
  expect(replaced.get(codex.paneId)).toMatchObject({ title: null, lastMessage: null });
});

it('records the first poll that sees working become idle', () => {
  useChatActivity.getState().hydrate([]);
  useChatActivity.getState().observe('mac', [agent('working', 1)], new Map(), 1000);
  const result = useChatActivity.getState().observe('mac', [agent('idle', 2)], new Map(), 2000);
  expect(result.get('w1:p1')?.completedAt).toBe(2000);
});

it('keeps old finished states out of Doing until it observes a new completion', () => {
  const finished = { ...agent('idle', 12, 12), agentStatus: 'done' as const };
  const first = useChatActivity.getState().observe('mac', [finished], new Map(), 1000);
  const unchanged = useChatActivity.getState().observe('mac', [finished], new Map(), 2000);
  expect(first.get(finished.paneId)?.completedAt).toBeNull();
  expect(unchanged.get(finished.paneId)?.completedAt).toBeNull();
  const next = { ...finished, stateChangeSeq: 14, completionSeq: 14 };
  const advanced = useChatActivity.getState().observe('mac', [next], new Map(), 3000);
  expect(advanced.get(finished.paneId)?.completedAt).toBe(3000);
});

it('persists an observation and loads it after a new app process', async () => {
  const database = {
    getAllAsync: jest.fn().mockResolvedValue([{
      connection_id: stored.connectionId,
      workspace_id: stored.workspaceId,
      pane_id: stored.paneId,
      session_sig: stored.sessionSig,
      activity_at: stored.activityAt,
      completed_at: stored.completedAt,
      status: stored.status,
      completion_seq: null,
      activity_stamp: stored.activityStamp,
      title: stored.title,
      last_message: stored.lastMessage,
    }]),
    runAsync: jest.fn().mockResolvedValue(undefined),
  } as unknown as SQLite.SQLiteDatabase;
  await saveChatActivity(database, stored);
  expect(database.runAsync).toHaveBeenCalledWith(expect.stringContaining('chat_activity'), 'mac', 'w1', 'w1:p1', 'session', 2000, 2000, 'idle', null, expect.any(String), 'Saved topic', 'Saved reply');
  expect(await loadChatActivity(database)).toEqual([stored]);
  await loadChatActivities(database);
  expect(useChatActivity.getState().byPane.get('mac\nw1:p1')).toEqual(stored);
});

it('writes later observations to the table', async () => {
  const database = { runAsync: jest.fn().mockResolvedValue(undefined) } as unknown as SQLite.SQLiteDatabase;
  useChatActivity.getState().hydrate([]);
  const stop = mirrorChatActivity(database);
  useChatActivity.getState().observe('mac', [agent('working', 1)], new Map(), 1000);
  await Promise.resolve();
  expect(database.runAsync).toHaveBeenCalledWith(expect.stringContaining('chat_activity'), 'mac', 'w1', 'w1:p1', 'session', 1000, null, 'working', null, expect.any(String), null, null);
  useChatActivity.getState().observe('mac', [agent('working', 1)], new Map(), 2000);
  expect(database.runAsync).toHaveBeenCalledTimes(1);
  stop();
});
