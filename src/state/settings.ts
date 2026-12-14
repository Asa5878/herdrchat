import { create } from 'zustand';

import { SETTINGS_DEFAULTS, type Settings } from '@/lib/settings';
export * from '@/lib/settings';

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
