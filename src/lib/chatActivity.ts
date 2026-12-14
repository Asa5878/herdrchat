import { chatTitle } from './chatTitle';
import { sessionSignature, type AgentInfo } from './herdr/models';

/**
 * What one poll observed about a chat, kept for Doing's grace period, the
 * title an agent's session had when the transcript could not be read, and the
 * last line it showed.
 *
 * Pure, so the phone and the desktop app observe a conversation the same way.
 * The record is shaped exactly like the phone's `chat_activity` row
 * (`StoredChatActivity`), so a saved row can be handed back in as `previous`
 * and saved again without conversion.
 */
export interface ChatActivityRecord {
  connectionId: string;
  workspaceId: string;
  paneId: string;
  sessionSig: string | null;
  activityAt: number;
  completedAt: number | null;
  status: string;
  completionSeq: number | null;
  activityStamp: string;
  title: string | null;
  lastMessage: string | null;
}

/** The preview a pane's transcript gave, cached against the session it belongs to. */
export interface ActivityPreview {
  sessionSig: string;
  preview: { text: string; timestamp: number | null };
}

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

/**
 * Observe one agent against what was learned about its pane before: the time
 * it last changed, the time its last turn finished, and the title and line it
 * had when a poll could not read them.
 *
 * A chat's identity is its session, not its slot. When the session signature
 * changes (a new chat in a recycled pane), the title and line kept from the
 * previous one are dropped rather than shown under the new chat.
 */
export function observeOne(
  connectionId: string,
  agent: AgentInfo,
  previous: ChatActivityRecord | undefined,
  cached: ActivityPreview | undefined,
  now: number
): ChatActivityRecord {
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
