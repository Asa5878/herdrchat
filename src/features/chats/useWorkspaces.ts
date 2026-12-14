import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { backoffDelay, needsTheUser } from '@/lib/poll';
import { useHostEvents } from '../useHostEvents';
import { usePollGate } from '../usePollGate';
import { useHostVersion } from '@/state/hostVersion';
import { checkHostTheme } from '@/state/hostTheme';
import { scanSlashCatalogue } from '@/state/slashCommands';
import { projectFoldersToScan, slashScanDue } from '@/lib/slashCommands';
import { useSettings } from '@/state/settings';
import { themeCheckDue } from '@/lib/theme/hostThemeClient';
import { yskReadDue } from '@/lib/youShouldKnow/client';
import { noteChats } from '@/lib/youShouldKnow/notes';
import { checkYouShouldKnow, setNoteChats } from '@/state/youShouldKnow';
import { useChatActivity } from '@/state/chatActivity';

import type { HerdrClient } from '@/lib/herdr/client';
import { errorText, HerdrError, type HerdrErrorCode } from '@/lib/herdr/protocol';
import {
  needsAttention,
  type Pane,
  type Snapshot,
} from '@/lib/herdr/models';
import { TranscriptStore } from '@/lib/transcript/store';
import { dropStalePreviews, refreshPreviews } from '@/lib/previews';
import { decodeProcessName, processNamesDue, processNamesWanted, terminalPanes } from '@/lib/terminal/rows';
import type { BatchAnswer } from '@/lib/herdr/socket';
import { keepUnchanged } from '@/lib/sameShape';
import { HOST_EVENTS, isLayoutEvent, LAYOUT_EVENTS } from '@/lib/herdr/events';
import { AGENT_VERBS_VERSION, atLeast } from '@/lib/herdr/version';
import { isTerminalAvailable } from '../../../modules/herdr-terminal/src';
import { POLL_TIMEOUT_MS, PROCESS_NAME_SWEEP_POLLS, WAKE_AFTER_MS } from '@/lib/herdr/timeouts';

import {
  buildSummaries,
  type CachedPreview,
  type ChatPreview,
  type ChatSummary,
  type PaneSummary,
} from '@/lib/chatSummaries';

/** The chat list model is shared with the desktop app; this file owns the phone's store. */
export { buildSummaries };
export type { CachedPreview, ChatPreview, ChatSummary, PaneSummary };

export interface WorkspacesState {
  summaries: ChatSummary[];
  loading: boolean;
  error: string | null;
  /** The failure's code (`auth_failed`, `connect_failed`, …), for choosing a way out. */
  errorCode: HerdrErrorCode | null;
  /** True when the connect failed because herdr isn't installed on the host. */
  herdrMissing: boolean;
  /**
   * True when herdr IS installed but its server isn't up.
   *
   * Distinct from `herdrMissing` because the fix is different and much smaller:
   * nothing to download, just a process to start.
   */
  serverStopped: boolean;
  refresh: () => Promise<void>;
}

const POLL_INTERVAL_MS = 3000;
/** The list's host-wide events in Spaces, which draws tabs and shells too. */
const SPACES_EVENTS = [...HOST_EVENTS, ...LAYOUT_EVENTS];
/**
 * The poll's rate while the host's event stream is delivering. Events carry
 * every change the list cares about; this is the safety net for the ones a
 * dropped stream would lose, and it should almost never be what updates a row.
 */
const LIVE_POLL_INTERVAL_MS = 30_000;
/** Coalesce a burst of events (working → done → idle) into one refresh. */
const EVENT_DEBOUNCE_MS = 250;

/**
 * Publishes chat rows: workspaces, agent statuses and per-workspace "last
 * message" previews, refreshed in ONE batched round-trip so rows read like
 * Messages — title, snippet, time.
 *
 * Refreshed on the host's word where the host can give it: one
 * `events.subscribe` stream over the SSH connection says when an agent's status
 * flips, a turn ends or a workspace comes and goes, and each event triggers a
 * refresh. The poll loop stays underneath as a safety net, slowed right down
 * while the stream is live and back at its old rate when it is not (a host
 * with no socket bridge, or a stream between reconnects).
 *
 * `primary` is false for the other hosts whose chats join the selected one's
 * list (`HostFeed`): the app's theme and the herdr version Settings shows are
 * the selected host's alone.
 */
export function useWorkspaces(
  client: HerdrClient | null,
  connectionId: string | null = null,
  primary = true
): WorkspacesState {
  const [summaries, setSummaries] = useState<ChatSummary[]>([]);
  // Starts true and is only ever cleared, never re-armed: switching servers
  // remounts the screen (it is keyed by connection id), which is React's own
  // answer to "reset state when a prop changes" and avoids a setState in an
  // effect body just to get back to the initial value.
  const [loading, setLoading] = useState(client !== null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<HerdrErrorCode | null>(null);
  const [herdrMissing, setHerdrMissing] = useState(false);
  const [serverStopped, setServerStopped] = useState(false);

  const polling = usePollGate();
  // The user's own battery/data tradeoff, applied on top of each screen's rate.
  const pollScale = useSettings((state) => state.pollScale);
  /**
   * Consecutive failures, for the backoff. A host that is down used to get a
   * failing SSH round-trip every three seconds forever, on a metered radio.
   */
  const failures = useRef(0);
  /** The code of the last failure, to tell a pause from a retry. */
  const lastCode = useRef<HerdrErrorCode | null>(null);

  /** Every agent pane the last refresh saw; what the event stream watches. */
  const [paneIds, setPaneIds] = useState<string[]>([]);
  /** Asks the running loop for a refresh soon. Set by the effect that owns the loop. */
  const kick = useRef<() => void>(() => undefined);
  /**
   * Previews to read on the next refresh whatever the counters say: the panes
   * events named, or `true` for every one (the first refresh, a resync).
   */
  const forcePreviews = useRef<true | Set<string>>(true);
  // Spaces draws tabs and shells too, so it hears when those change, on a
  // herdr that knows the events. Read after a poll set the panes, so the
  // version is the one that poll reported.
  const listMode = useSettings((state) => state.listMode);
  const hostEvents = listMode === 'spaces' && atLeast(client?.reportedVersion, AGENT_VERBS_VERSION)
    ? SPACES_EVENTS
    : HOST_EVENTS;
  const live = useHostEvents(client, paneIds, polling, (event) => {
    // The event may report the final idle state after a fast turn. Its preview
    // is still new, even though this agent is no longer working. Only that
    // pane's, though: one event forced every chat's transcript to be read.
    // A tab or shell opened, closed or moved changes the list and no
    // transcript, and the desktop sends one per step of a resize.
    if (!isLayoutEvent(event.event)) {
      const forced = forcePreviews.current;
      if (event.paneId === null) forcePreviews.current = true;
      else if (forced !== true) forced.add(event.paneId);
    }
    kick.current();
  }, hostEvents);
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  /**
   * When the host theme was last checked; null asks for a check on the next
   * poll that works. The check rides on this loop rather than a timer of its
   * own (see `themeCheckDue`): it needs a live connection, and this loop is
   * already the one that knows when there is one.
   */
  const lastThemeCheck = useRef<number | null>(null);
  const useHostThemes = useSettings((state) => state.useHostThemes);
  const themeEnabled = useRef(useHostThemes);
  useEffect(() => {
    themeEnabled.current = useHostThemes;
  }, [useHostThemes]);
  /**
   * When the slash-command catalogue was last scanned, the same way again:
   * null scans on the next poll that works (the first after connecting, a
   * pull), and otherwise every ten minutes (`slashScanDue`). Not on coming
   * back to the app: a command installed meanwhile can wait for the cadence
   * or a pull, and the scan is the heaviest of these side tasks.
   */
  const lastSlashScan = useRef<number | null>(null);
  /**
   * When "You should know" was last read, the theme's way again
   * (`yskReadDue`, every 10 s); the store itself keeps when it last looked
   * for the plugin (every ten minutes). A pull asks for both at once.
   */
  const lastNotesRead = useRef<number | null>(null);
  const detectNotesNext = useRef(false);
  // Back from the background, the theme may have been changed by the agent
  // the person left to do it. Checked on the first poll after, not 10 s later.
  // After a long time away the connection may be dead under a suspended app;
  // `wake` drops it in seconds rather than letting the first poll wait it out.
  const awaySince = useRef<number | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') awaySince.current ??= Date.now();
      if (state !== 'active') return;
      const away = awaySince.current;
      awaySince.current = null;
      if (away !== null && Date.now() - away >= WAKE_AFTER_MS) void client?.wake();
      lastThemeCheck.current = null;
      lastNotesRead.current = null;
    });
    return () => subscription.remove();
  }, [client]);

  const previews = useRef(new Map<string, CachedPreview>());
  const activityHydrated = useChatActivity((state) => state.hydrated);
  const tick = useRef(0);
  const seqs = useRef(new Map<string, number>());
  /** The program in front in each terminal row's pane, asked for now and then (`refreshProcessNames`). */
  const processNames = useRef(new Map<string, CachedProcessName>());
  const processTick = useRef(0);
  /** A round of `refreshProcessNames` is still out: the next poll starts none. */
  const processNamesAsking = useRef(false);
  /**
   * Which view the list shows. Names are asked only for Spaces, the one view
   * with terminal rows, and only where a terminal can open (`processNamesWanted`).
   */
  const listModeRef = useRef(listMode);
  useEffect(() => {
    listModeRef.current = listMode;
  }, [listMode]);
  const alive = useRef(true);

  /**
   * Resolves true when the poll failed, so the loop knows whether to back off.
   * `recent` is a snapshot already read, which this round uses instead of its own.
   */
  const refresh = useCallback(async (recent?: Snapshot): Promise<boolean> => {
    if (client === null) return false;
    try {
      // One call, not two. `api snapshot` returns the whole session — workspaces
      // and agents together — so asking `workspace list` as well was a second
      // SSH round-trip for data we already had.
      //
      // The fallback is not defensive padding: `snapshot.workspaces` is null
      // only when this herdr does not send the field, which is a real
      // possibility on a host we have not seen. Null means ask; empty means
      // there genuinely are none, and asking again would be pointless.
      const snapshot = recent ?? (await client.snapshot());
      // Rides along with the poll that already runs. Settings reads this rather
      // than asking the host itself — see `state/hostVersion`. The selected
      // host's only: another host's poll runs alongside it and would
      // otherwise overwrite it with that host's herdr.
      if (primary && connectionId !== null) {
        useHostVersion.getState().setVersion(connectionId, snapshot.version);
      }
      const workspaces = snapshot.workspaces ?? (await client.workspaces());
      // Unmounted mid-flight: not a failure, just nothing left to do with it.
      if (!alive.current) return false;

      const store = new TranscriptStore(client.transport);
      dropStalePreviews(snapshot.agents, previews.current);
      const force = forcePreviews.current;
      forcePreviews.current = new Set();
      processTick.current += 1;
      // Not awaited, and one round at a time: a round is one SSH exec for all
      // the panes, up to POLL_TIMEOUT_MS, and the list (statuses, Needs you)
      // must not wait on a program's name. What lands shows on the next poll.
      if (!processNamesAsking.current && processNamesWanted(listModeRef.current, isTerminalAvailable)) {
        processNamesAsking.current = true;
        void refreshProcessNames(
          (paneIds) => client.socket.callEach(
            'pane.process_info',
            paneIds.map((paneId) => ({ pane_id: paneId })),
            POLL_TIMEOUT_MS
          ),
          snapshot.panes,
          processNames.current,
          // Not on `force`: every host event forces the previews, and a
          // busy agent would turn that into a socket call per shell pane.
          processTick.current % PROCESS_NAME_SWEEP_POLLS === 1
        ).finally(() => {
          processNamesAsking.current = false;
        });
      }
      await refreshPreviews(store, snapshot.agents, previews.current, tick, force, seqs.current);
      if (!alive.current) return false;
      const observed = useChatActivity.getState().observe(
        connectionId ?? '',
        snapshot.agents,
        previews.current,
        Date.now()
      );
      const built = buildSummaries(
        workspaces,
        snapshot.agents,
        previews.current,
        snapshot.restoreErrors,
        snapshot.panes,
        processNameMap(processNames.current),
        { tabs: snapshot.tabs, layouts: snapshot.layouts },
        observed
      );
      // A poll that saw nothing new keeps the rows it had, so neither the
      // list nor its rows render again; one that changed a row changes that row.
      setSummaries((previous) => keepUnchanged(previous, built, (summary) => summary.workspaceId));
      const ids = snapshot.agents.map((agent) => agent.paneId);
      setPaneIds((previous) => (previous.join('\n') === ids.join('\n') ? previous : ids));
      setError(null);
      setErrorCode(null);
      lastCode.current = null;
      setHerdrMissing(false);
      setServerStopped(false);
      // After the list is published, and not awaited: the theme is a side
      // task of this poll, and a slow or failing check must neither delay the
      // rows nor turn into the list's error. `checkHostTheme` never rejects.
      // The selected host's only: the app wears one theme.
      const now = Date.now();
      if (primary && connectionId !== null && themeEnabled.current && themeCheckDue(lastThemeCheck.current, now)) {
        lastThemeCheck.current = now;
        void checkHostTheme(connectionId, client.transport);
      }
      // The slash commands, a side task the same way: after the rows, not
      // awaited, never the list's error. Every host's, another host's
      // too: each has its own Claude Code and its own home folder, read
      // through its own client. `scanSlashCatalogue` never rejects, and never
      // runs two at once for one connection (b704ec8 was reverted for a scan
      // that queued in front of everything else).
      if (connectionId !== null && slashScanDue(lastSlashScan.current, now)) {
        lastSlashScan.current = now;
        // The open chats' folders with it, so a project's commands are read
        // again on the cadence, not only on a thread's first open.
        void scanSlashCatalogue(connectionId, client.transport, { host: true, cwds: projectFoldersToScan(snapshot.agents) });
      }
      // "You should know", every host's (their notes add up): which chats a
      // note can be for, and the notes themselves on their cadence.
      // `checkYouShouldKnow` never rejects, and on a host without the plugin
      // it is one look every ten minutes and nothing else.
      if (connectionId !== null) {
        setNoteChats(connectionId, noteChats(snapshot.agents, snapshot.workspaces));
        if (yskReadDue(lastNotesRead.current, now)) {
          lastNotesRead.current = now;
          const detect = detectNotesNext.current;
          detectNotesNext.current = false;
          void checkYouShouldKnow(connectionId, client.transport, { detect, now });
        }
      }
      return false;
    } catch (thrown) {
      if (!alive.current) return true;
      const failure = thrown instanceof HerdrError ? thrown : null;
      setError(failure?.message ?? (errorText(thrown)));
      setErrorCode(failure?.code ?? null);
      lastCode.current = failure?.code ?? null;
      setHerdrMissing(failure?.code === 'herdr_not_found');
      setServerStopped(failure?.code === 'server_not_running');
      return true;
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [client, connectionId, primary, activityHydrated]);

  useEffect(() => {
    alive.current = true;
    // Backgrounded, or a conversation open on top of us: either way nobody is
    // reading this list, and the thread's own poll covers what they ARE reading.
    // Expo Router's native stack keeps this screen mounted underneath a pushed
    // route, so without the gate both loops ran at once.
    if (client === null || !polling) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let again = false;
    let stopped = false;
    /** The next round asks the host itself: the first one, and any a kick asks for. */
    let fresh = true;

    // A chained timeout rather than an interval: an interval on a slow host
    // stacks overlapping polls, and each one costs a round-trip.
    const loop = async () => {
      if (stopped) return;
      if (inFlight) {
        // A kick landed mid-refresh. Its cause may postdate what that refresh
        // read, so run once more when it finishes rather than dropping it.
        again = true;
        return;
      }
      inFlight = true;
      // On iPad the open chat beside this list reads the snapshot every couple
      // of seconds. One it read within this round's interval is this round's,
      // and the next round comes that much sooner, so the rows are never older
      // than the interval. Alone, the list's own last read is a full interval
      // old by now, so it asks as before.
      const interval = liveRef.current ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS * pollScale;
      const recent = fresh ? null : client.recentSnapshot(interval);
      fresh = false;
      const failed = await refresh(recent?.snapshot);
      inFlight = false;
      if (!alive.current || stopped) return;
      failures.current = failed ? failures.current + 1 : 0;
      // Paused, not retried: see `needsTheUser`. A kick (a pull to refresh)
      // starts it again.
      if (failed && needsTheUser(lastCode.current) && !again) return;
      const base = liveRef.current ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS * pollScale;
      schedule(again ? EVENT_DEBOUNCE_MS : backoffDelay(base, failures.current) - (recent?.ageMs ?? 0));
      again = false;
    };
    const schedule = (delayMs: number) => {
      if (stopped) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => void loop(), delayMs);
    };
    // Mid-refresh, a kick only asks for one more round. Scheduling a timer
    // instead lost it: the refresh's own `schedule(backoff)` cleared that timer
    // when it finished first, and "Needs you" waited for the next slow poll (#88).
    kick.current = () => {
      fresh = true;
      if (inFlight) again = true;
      else schedule(EVENT_DEBOUNCE_MS);
    };
    void loop();

    return () => {
      stopped = true;
      alive.current = false;
      kick.current = () => undefined;
      if (timer !== null) clearTimeout(timer);
    };
  }, [client, refresh, polling, pollScale]);

  return {
    summaries,
    loading,
    error,
    errorCode,
    herdrMissing,
    serverStopped,
    // A manual pull is a fresh start: clear the backoff so an explicit retry is
    // never made to wait out a penalty the user did not cause.
    refresh: useCallback(async () => {
      failures.current = 0;
      forcePreviews.current = true;
      lastThemeCheck.current = null;
      lastSlashScan.current = null;
      lastNotesRead.current = null;
      detectNotesNext.current = true;
      // Resumes a loop paused on a failure that needed the user.
      if (!(await refresh())) kick.current();
    }, [refresh]),
  };
}

// MARK: - Internals

/** The preview sweep's pure rules live in `src/lib/previews.ts` (shared with the desktop app). */
export { dropStalePreviews, refreshPreviews } from '@/lib/previews';

/**
 * A terminal row's program, with the terminal it was read from (herdr
 * recycles pane ids). `name` is null when herdr gave none (an older herdr
 * without `pane.process_info`, nothing in front): kept so that pane is asked
 * again only on a sweep, not on every poll.
 */
export interface CachedProcessName {
  terminalId: string | null;
  name: string | null;
}

/**
 * Ask herdr which program is in front in each terminal row's pane: one seen
 * for the first time now, all of them on a sweep. All of them in ONE ask
 * (`askAll`, the socket's `callEach`): one SSH channel however many panes
 * there are, since a channel per pane, side by side, ran past the host's
 * session limit and reset the connection under an open terminal (PR #164
 * review). The CLI-only host and the Demo, which have no socket, keep the
 * row's fallback ("Shell"). Best-effort: a failed ask keeps what was known,
 * and never becomes the list's error; one pane failing leaves the others'
 * answers standing.
 */
export async function refreshProcessNames(
  askAll: (paneIds: readonly string[]) => Promise<readonly BatchAnswer[]>,
  panes: readonly Pane[],
  cache: Map<string, CachedProcessName>,
  sweep: boolean
): Promise<void> {
  const rows = panes.flatMap((pane) => terminalPanes([pane], pane.workspaceId));
  const live = new Map(rows.map((row) => [row.paneId, row.pane.terminalId]));
  for (const [paneId, cached] of cache) {
    if (live.get(paneId) !== cached.terminalId) cache.delete(paneId);
  }
  const due = processNamesDue(rows, cache, sweep);
  if (due.length === 0) return;
  let answers: readonly BatchAnswer[] = [];
  try {
    answers = await askAll(due);
  } catch {
    // Every pane unanswered, below.
  }
  due.forEach((paneId, index) => {
    const terminalId = live.get(paneId) ?? null;
    const answer = answers[index];
    if (answer?.ok === true) {
      cache.set(paneId, { terminalId, name: decodeProcessName(answer.result) });
    } else if (!cache.has(paneId)) {
      // A name known before is kept; none known is recorded as none, so the
      // pane waits for the sweep. The row says what it can without it.
      cache.set(paneId, { terminalId, name: null });
    }
  });
}

function processNameMap(cache: ReadonlyMap<string, CachedProcessName>): Map<string, string> {
  return new Map([...cache].flatMap(([paneId, cached]) => (cached.name === null ? [] : [[paneId, cached.name] as const])));
}

export function summaryNeedsAttention(summary: ChatSummary): boolean {
  return needsAttention(summary.status);
}
