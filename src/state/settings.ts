import { create } from 'zustand';

import { DEFAULT_LIST_MODE, type ListMode } from '@/lib/listModes';
import type { UsageShown } from '@/lib/usage/usageRows';
import type { ThemePreference } from '@/theme/ThemeProvider';

/**
 * App-wide preferences that aren't tied to a single host.
 *
 * Hydrated once at launch from the `settings` table and written back on change,
 * so the store stays the single source of truth for render and the database is
 * only ever a mirror.
 */
export interface Settings {
  themePreference: ThemePreference;
  /**
   * Show the agent's machinery (tool calls, tool results, thinking) as chips
   * inside bubbles. Off by default: a run of a dozen tool chips between two
   * sentences made the thread read like a log rather than a conversation.
   * Switchable from Settings and from each chat's header.
   */
  showToolActivity: boolean;
  /** Subagent chatter. Off by default: it is rarely what you opened the app for. */
  showSidechain: boolean;
  /** Haptic feedback on sends, taps and confirmations. */
  haptics: boolean;
  /**
   * Return on a hardware keyboard sends, and Shift-Return or Option-Return
   * starts a new line, the way a chat app on a Mac behaves. On by default,
   * since it only ever applies to a hardware keyboard: the on-screen
   * keyboard's Return is a newline either way (#155). Off restores #113:
   * Return is a newline and Command-Return sends. iOS only; Android has no
   * key commands, so Return is a newline there always.
   */
  returnSends: boolean;
  /** Push notifications when an agent blocks or finishes. */
  notifications: boolean;
  /**
   * Seconds between status polls, as a multiplier on each screen's own rate.
   *
   * A preference rather than a constant because this is the app's whole
   * battery and cellular cost, and only the person holding the phone knows
   * whether they are on wifi at a desk or on a train. `1` is the original
   * behaviour; higher numbers poll proportionally less often.
   */
  pollScale: PollScale;
  /**
   * Whether the swipe-a-chat-row gesture has been used once.
   *
   * Not a preference — nothing in Settings shows it — but it belongs here
   * anyway: it is a persisted boolean the UI reads during render, which is
   * exactly what this store and its table are. Giving it a second mechanism
   * would mean a second hydration path for one bit.
   */
  seenSwipeHint: boolean;
  /** The first-launch welcome has been seen (or skipped). */
  welcomeSeen: boolean;
  /** The one-time request for a GitHub star was answered either way. */
  starAsked: boolean;
  /** Days the app was opened on a real host, as `encodeActiveDays` writes it. */
  activeDays: string;
  /**
   * Colour the app with the selected host's `~/.herdrchat/theme.json`. On by
   * default: a host without the file looks the same either way, and a host
   * with one has it because someone asked for it. Off renders the app's own
   * colours and leaves the file alone.
   */
  useHostThemes: boolean;
  /**
   * What the chats list shows: a card per workspace (`spaces`) or a row per
   * agent (`agents`), picked from its title (`listModes`). Kept, so the app
   * opens on the view last used.
   */
  listMode: ListMode;
  /**
   * Whether the chat list's Claude usage footer shows what is left of each
   * limit or how much of it is used so far, picked from the footer's own
   * sheet. Left by default: the footer answers "how much can I still do".
   */
  usageShown: UsageShown;
  /**
   * Hours a finished conversation stays in Working before Recently lists it.
   *
   * Two by default. A preference rather than a constant because "just
   * finished" means a different stretch of time on a desk than on a train,
   * and only the person holding the phone knows which one they are on.
   */
  doingHours: number;
  /**
   * How many conversations Recently lists, newest first.
   *
   * Twenty by default. A preference because the useful window depends on how
   * busy the person's week is; the rest stay searchable.
   */
  recentLimit: number;
}

/** The Working window when nothing has been picked. */
export const DEFAULT_DOING_HOURS = 2;

/** How many conversations Recently lists when nothing has been picked. */
export const DEFAULT_RECENT_LIMIT = 20;

export function decodeUsageShown(value: string | null): UsageShown {
  return value === 'used' ? 'used' : 'left';
}

/**
 * Offered as a scale rather than raw seconds because the two screens poll at
 * different rates for good reasons — the open conversation is more urgent than
 * the list behind it — and a single "refresh every N seconds" would have to
 * flatten that or expose two settings nobody wants to reason about.
 */
export const POLL_SCALES = [1, 2, 5] as const;
export type PollScale = (typeof POLL_SCALES)[number];

export function isPollScale(value: unknown): value is PollScale {
  return (POLL_SCALES as readonly unknown[]).includes(
    typeof value === 'string' ? Number(value) : value
  );
}

/** Parse a stored value, clamping to something sane. A bad row must not spin the loop. */
export function decodePollScale(value: string | null): PollScale {
  const parsed = Number(value);
  return isPollScale(parsed) ? (parsed as PollScale) : SETTINGS_DEFAULTS.pollScale;
}

/** A stored whole number of hours or chats; a missing or bad row is the fallback. */
function decodeWhole(value: string | null, fallback: number): number {
  if (value === null || value.trim() === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : fallback;
}

/** Hours, as the Working section means them: whole, never negative. */
export const decodeDoingHours = (value: string | null): number =>
  decodeWhole(value, DEFAULT_DOING_HOURS);

/** How many conversations Recently lists, newest first. */
export const decodeRecentLimit = (value: string | null): number =>
  decodeWhole(value, DEFAULT_RECENT_LIMIT);

export const SETTINGS_DEFAULTS: Settings = {
  themePreference: 'system',
  showToolActivity: false,
  showSidechain: false,
  haptics: true,
  returnSends: true,
  notifications: false,
  pollScale: 1,
  seenSwipeHint: false,
  welcomeSeen: false,
  starAsked: false,
  activeDays: '',
  useHostThemes: true,
  listMode: DEFAULT_LIST_MODE,
  usageShown: 'left',
  doingHours: DEFAULT_DOING_HOURS,
  recentLimit: DEFAULT_RECENT_LIMIT,
};

interface SettingsState extends Settings {
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  hydrate: (values: Partial<Settings>) => void;
}

export const useSettings = create<SettingsState>((setState) => ({
  ...SETTINGS_DEFAULTS,
  set: (key, value) => setState({ [key]: value } as Partial<SettingsState>),
  hydrate: (values) => setState(values as Partial<SettingsState>),
}));

/**
 * Read a boolean setting outside React — the haptics helper needs it from
 * plain event handlers, where a hook isn't available.
 */
export function settingsSnapshot(): Settings {
  const state = useSettings.getState();
  return {
    themePreference: state.themePreference,
    showToolActivity: state.showToolActivity,
    showSidechain: state.showSidechain,
    haptics: state.haptics,
    returnSends: state.returnSends,
    notifications: state.notifications,
    pollScale: state.pollScale,
    seenSwipeHint: state.seenSwipeHint,
    welcomeSeen: state.welcomeSeen,
    starAsked: state.starAsked,
    activeDays: state.activeDays,
    useHostThemes: state.useHostThemes,
    listMode: state.listMode,
    usageShown: state.usageShown,
    doingHours: state.doingHours,
    recentLimit: state.recentLimit,
  };
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** Settings are stored as strings; these keep the encoding in one place. */
export const encodeBool = (value: boolean) => (value ? '1' : '0');
export const decodeBool = (value: string | null, fallback: boolean) =>
  value === null ? fallback : value === '1';
