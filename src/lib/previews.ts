import {
  hasSessionReference,
  isConversationalAgent,
  sessionSignature,
  type AgentInfo,
} from './herdr/models';
import type { CachedPreview } from './chatSummaries';
import { previewText, type PreviewRequest, type TranscriptStore } from './transcript/store';

/**
 * The chat list's last-message previews: which panes to read, and caching the
 * answer against the session it belongs to. Shared by the phone and the
 * desktop app; the only thing either supplies is a store that can read the
 * newest message of each requested transcript in one round-trip.
 */
export type PreviewStore = Pick<TranscriptStore, 'latestMessages'>;

/**
 * Refresh the last-message previews in one batched round-trip, one line per
 * conversational agent. Active or preview-less panes refresh every poll;
 * everything else joins a full sweep every fifth poll, so steady-state traffic
 * stays small.
 *
 * One per agent rather than one per workspace: a workspace with two agents
 * used to fetch only the elected one's line, so the other agent's row had
 * nothing to show and its unread dot could never light.
 *
 * `seqs` holds each pane's `stateChangeSeq` from the last successful refresh. A
 * turn that starts and ends between two polls looks idle both times, so it
 * used to wait for the sweep, up to five polls, for its reply to show and its
 * dot to light. A moved counter refreshes that pane now (#115).
 */
export async function refreshPreviews(
  store: PreviewStore,
  agents: readonly AgentInfo[],
  previews: Map<string, CachedPreview>,
  tick: { current: number },
  force: boolean | ReadonlySet<string> = false,
  seqs: Map<string, number> = new Map()
): Promise<void> {
  tick.current += 1;
  const fullSweep = force === true || tick.current % 5 === 1; // includes the very first poll
  const named = (paneId: string) => typeof force !== 'boolean' && force.has(paneId);

  const requests: PreviewRequest[] = [];
  /** The session each request was made for; the answer is filed under it. */
  const requestedFor = new Map<string, string>();
  for (const agent of agents) {
    // A chat's identity is its session, not its slot. Until an agent reports a
    // concrete session id we cannot tell a new chat's transcript from the
    // previous one's under the same project dir — so we never fall back to the
    // newest .jsonl here. The row shows its live status line instead of a
    // preview that might belong to a foreign conversation.
    if (!isConversationalAgent(agent) || !hasSessionReference(agent)) continue;
    const sessionId = agent.agentSession?.value ?? null;
    const sessionSig = sessionSignature([agent]);
    if (sessionId === null || sessionSig === null) continue;

    const active = agent.agentStatus !== 'idle' && agent.agentStatus !== 'unknown';
    const last = seqs.get(agent.paneId);
    const moved = agent.stateChangeSeq !== null && last !== undefined && last !== agent.stateChangeSeq;
    if (!fullSweep && !active && !moved && !named(agent.paneId) && previews.get(agent.paneId)?.sessionSig === sessionSig) continue;

    requests.push({
      workspaceId: agent.workspaceId,
      key: agent.paneId,
      cwd: agent.cwd,
      sessionId,
      sessionKind: agent.agentSession?.kind,
      agent: agent.agent ?? undefined,
    });
    requestedFor.set(agent.paneId, sessionSig);
  }
  // Only after a refresh that worked, so a failed one is retried next poll.
  const remember = () => {
    seqs.clear();
    for (const agent of agents) {
      if (agent.stateChangeSeq !== null) seqs.set(agent.paneId, agent.stateChangeSeq);
    }
  };
  if (requests.length === 0) {
    remember();
    return;
  }

  // Best-effort: a failed fetch keeps the previous snippets rather than
  // erroring the whole list.
  let latest: Awaited<ReturnType<PreviewStore['latestMessages']>>;
  try {
    latest = await store.latestMessages(requests);
  } catch {
    return;
  }
  remember();

  for (const [paneId, message] of latest) {
    const text = previewText(message);
    const sessionSig = requestedFor.get(paneId);
    if (text === null || sessionSig === undefined) continue;
    previews.set(paneId, {
      sessionSig,
      preview: { text, timestamp: message.timestamp, fromUser: message.role === 'user' },
    });
  }
}

/**
 * Forget cached previews that can no longer be shown: a pane that left the
 * snapshot, or one whose session is gone or different. `buildSummaries` would
 * hide them anyway; dropping them keeps the map from growing and makes the next
 * poll fetch the new chat's line.
 */
export function dropStalePreviews(
  agents: readonly AgentInfo[],
  previews: Map<string, CachedPreview>
): void {
  const byPane = new Map(agents.map((agent) => [agent.paneId, agent]));
  for (const [paneId, cached] of previews) {
    const agent = byPane.get(paneId);
    if (agent === undefined || sessionSignature([agent]) !== cached.sessionSig) previews.delete(paneId);
  }
}
