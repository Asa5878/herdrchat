import type * as SQLite from 'expo-sqlite';
import { create } from 'zustand';

import { chatTitle } from '@/lib/chatTitle';
import {
  sessionSignature,
  type AgentInfo,
} from '@/lib/herdr/models';
import {
  loadChatActivity,
  saveChatActivity,
  type StoredChatActivity,
} from './db';

/** Doing's window, in milliseconds, from the hours the person picked. */
export function doingGraceMs(hours: number): number {
  return Math.max(0, hours) * 60 * 60 * 1000;
}

/**
 * The default Doing window (`DEFAULT_DOING_HOURS`), for callers that have not
 * read the setting. Kept apart from `settings.ts` so a test mocking the
 * settings store cannot turn it into NaN.
 */
export const DOING_GRACE_MS = doingGraceMs(2);

interface ActivityPreview {
  sessionSig: string;
  preview: { text: string; timestamp: number | null };
}

interface ChatActivityState {
  byPane: ReadonlyMap<string, StoredChatActivity>;
  hydrated: boolean;
  hydrate: (rows: readonly StoredChatActivity[]) => void;
  observe: (
    connectionId: string,
    agents: readonly AgentInfo[],
    previews: ReadonlyMap<string, ActivityPreview>,
    now: number
  ) => ReadonlyMap<string, StoredChatActivity>;
  clearConnection: (connectionId: string) => void;
  forgetMessages: () => void;
}

const keyOf = (connectionId: string, paneId: string) => `${connectionId}\n${paneId}`;

/**
 * A pane's state and title, not its changing spinner. A changed poll gets the
 * observation time; an unchanged poll keeps the original time.
 */
export function activityStamp(agent: AgentInfo): string {
  return JSON.stringify([
    agent.agent,
    agent.agentStatus,
    agent.agentSession?.value ?? null,
    agent.stateChangeSeq,
    agent.completionSeq,
    agent.inputPending,
    agent.name,
    agent.title,
  ]);
}

function observeOne(
  connectionId: string,
  agent: AgentInfo,
  previous: StoredChatActivity | undefined,
  cached: ActivityPreview | undefined,
  now: number
): StoredChatActivity {
  const liveSessionSig = sessionSignature([agent]);
  const sessionSig = liveSessionSig ?? (
    agent.agent === 'codex' && previous?.workspaceId === agent.workspaceId && previous.sessionSig?.startsWith('codex:')
      ? previous.sessionSig
      : null
  );
  const stamp = activityStamp(agent);
  const sameSession = previous !== undefined && previous.workspaceId === agent.workspaceId && previous.sessionSig === sessionSig;
  const retainedActivity = sameSession && previous.activityStamp === stamp;
  const activityAt = retainedActivity ? previous.activityAt : now;
  const terminal = agent.agentStatus === 'idle' || agent.agentStatus === 'done';
  const newlyFinished = terminal && sameSession && (
    previous.status === 'working' ||
    (agent.completionSeq !== null && agent.completionSeq > (previous.completionSeq ?? -1))
  );
  const completionStillCurrent = terminal && sameSession &&
    previous.completedAt !== null &&
    previous.completionSeq === agent.completionSeq;
  const preview = cached !== undefined && cached.sessionSig === liveSessionSig ? cached.preview : undefined;
  const previewAt = preview?.timestamp ?? null;
  const completedAt = completionStillCurrent
    ? previous.completedAt
    : newlyFinished
      ? previewAt !== null && previewAt > previous.activityAt ? previewAt : now
      : null;
  const title = chatTitle({
    agentName: agent.name,
    sessionTitle: agent.title,
    workspaceLabel: null,
    workspaceId: null,
  }) || (sameSession ? previous.title : null);
  const lastMessage = preview?.text.trim() || (sameSession ? previous.lastMessage : null);
  if (retainedActivity && previous.completedAt === completedAt &&
      previous.title === title && previous.lastMessage === lastMessage) return previous;

  return {
    connectionId,
    workspaceId: agent.workspaceId,
    paneId: agent.paneId,
    sessionSig,
    activityAt,
    completedAt,
    status: agent.agentStatus,
    completionSeq: agent.completionSeq,
    activityStamp: stamp,
    title,
    lastMessage,
  };
}

let hydrating = false;

export const useChatActivity = create<ChatActivityState>((setState, getState) => ({
  byPane: new Map(),
  hydrated: false,
  hydrate: (rows) => {
    hydrating = true;
    try {
      setState((state) => {
        const merged = new Map(rows.map((row) => [keyOf(row.connectionId, row.paneId), row]));
        // A poll that landed before hydration is newer than the stored answer.
        for (const [key, row] of state.byPane) merged.set(key, row);
        return { byPane: merged, hydrated: true };
      });
    } finally {
      hydrating = false;
    }
  },
  observe: (connectionId, agents, previews, now) => {
    const previous = getState().byPane;
    let next: Map<string, StoredChatActivity> | undefined;
    const observed = new Map<string, StoredChatActivity>();
    for (const agent of agents) {
      const key = keyOf(connectionId, agent.paneId);
      const prior = previous.get(key);
      const row = observeOne(connectionId, agent, prior, previews.get(agent.paneId), now);
      if (row !== prior) {
        next ??= new Map(previous);
        next.set(key, row);
      }
      observed.set(agent.paneId, row);
    }
    if (next !== undefined) setState({ byPane: next });
    return observed;
  },
  clearConnection: (connectionId) => setState((state) => ({
    byPane: new Map([...state.byPane].filter(([, row]) => row.connectionId !== connectionId)),
  })),
  forgetMessages: () => setState((state) => ({
    byPane: new Map([...state.byPane].map(([key, row]) => [
      key,
      row.lastMessage === null ? row : { ...row, lastMessage: null },
    ])),
  })),
}));

export async function loadChatActivities(db: SQLite.SQLiteDatabase): Promise<void> {
  useChatActivity.getState().hydrate(await loadChatActivity(db));
}

/** Keep SQLite in step with every observation, skipping the launch hydrate. */
export function mirrorChatActivity(db: SQLite.SQLiteDatabase): () => void {
  return useChatActivity.subscribe((next, previous) => {
    if (hydrating || next.byPane === previous.byPane) return;
    for (const [key, row] of next.byPane) {
      if (previous.byPane.get(key) === row) continue;
      void saveChatActivity(db, row).catch(() => undefined);
    }
  });
}
