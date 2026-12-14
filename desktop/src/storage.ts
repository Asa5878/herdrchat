import { invoke } from "@tauri-apps/api/core";
import type { ChatActivityRecord } from "@/lib/chatActivity";
import type { ChatPref } from "@/lib/chatPrefs";
import type { ThreadRead } from "@/lib/unread";
import { decodeListMode } from "@/lib/listModes";
import {
  SETTINGS_DEFAULTS,
  decodeBool,
  decodeDoingHours,
  decodeRecentLimit,
  encodeBool,
  isThemePreference,
} from "@/lib/settings";
import { native, type Host } from "./host";

export type Saved = {
  settings: Record<string, string>;
  prefs: [string, ChatPref][];
  reads: [string, ThreadRead][];
  prompts: string[];
  activity: ChatActivityRecord[];
};
export const connection = (host: Host) => (host === "Demo" ? "demo" : "local");
export const fonts = ["Menlo", "Monaco", "Consolas", "monospace"];
export const sizes = [12, 14, 15, 16, 17, 18, 20, 22, 24];
function size(value: string | undefined, fallback: number) {
  return sizes.includes(Number(value)) ? Number(value) : fallback;
}
/** The sidebar's width, until the reader drags its edge. Matches `--side`. */
export const SIDEBAR_DEFAULT = 320;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 520;
/** Never let the chat narrower than this, whatever the reader dragged to. */
export const DETAIL_MIN = 380;
export function sidebarWidth(value: number) {
  return Math.round(Math.min(Math.max(value, SIDEBAR_MIN), SIDEBAR_MAX));
}
function sidebar(value: string | undefined) {
  const px = Number(value);
  return Number.isFinite(px) && px > 0 ? sidebarWidth(px) : SIDEBAR_DEFAULT;
}
export function decode(settings: Saved["settings"]) {
  const d = SETTINGS_DEFAULTS;
  return {
    themePreference: isThemePreference(settings.themePreference)
      ? settings.themePreference
      : d.themePreference,
    listMode: decodeListMode(settings.listMode ?? null),
    doingHours: decodeDoingHours(settings.doingHours ?? null),
    recentLimit: decodeRecentLimit(settings.recentLimit ?? null),
    showToolActivity: decodeBool(settings.showToolActivity ?? null, d.showToolActivity),
    showSidechain: decodeBool(settings.showSidechain ?? null, d.showSidechain),
    showThinking: decodeBool(settings.showThinking ?? null, false),
    returnSends: decodeBool(settings.returnSends ?? null, d.returnSends),
    fontSize: size(settings.fontSize, 17),
    sidebar: sidebar(settings.sidebar),
    terminalSize: size(settings.terminalSize, 14),
    terminalFont: fonts.find((f) => f === settings.terminalFont) ?? "Menlo",
    terminalTheme: isThemePreference(settings.terminalTheme)
      ? settings.terminalTheme
      : ("dark" as const),
    folded: settings.folded ?? "",
  };
}
export type Options = ReturnType<typeof decode>;
export type SetOption = <K extends keyof Options>(key: K, value: Options[K]) => void;
export const encode = (value: Options[keyof Options]) =>
  typeof value === "boolean" ? encodeBool(value) : String(value);

type Change =
  | { kind: "setting"; key: string; value: string }
  | ({ kind: "pref"; key: string } & ChatPref)
  | ({ kind: "read"; key: string } & ThreadRead)
  | { kind: "activity"; rows: ChatActivityRecord[] }
  | { kind: "prompt"; text: string; at: number }
  | { kind: "clearMessages" | "clearPrompts" };

// Only the browser preview uses web storage; it never has access to a local agent.
function browserDemo(): Saved {
  return (
    JSON.parse(localStorage.getItem("desktop.demo") ?? "null") ?? {
      settings: {},
      prefs: [],
      reads: [],
      prompts: [],
      activity: [],
    }
  );
}
let pending = Promise.resolve();
export async function load(host: Host): Promise<Saved> {
  await pending;
  return native ? invoke<Saved>("load_state", { host: connection(host) }) : browserDemo();
}
export function save(host: Host, change: Change) {
  // Keep rapid successive toggles and a following host switch in user order.
  const result = pending.then(async () => {
    if (native) return invoke<void>("save_state", { host: connection(host), change });
    const s = browserDemo();
    switch (change.kind) {
      case "setting":
        s.settings[change.key] = change.value;
        break;
      case "pref":
        s.prefs = [...new Map(s.prefs).set(change.key, change)];
        break;
      case "read":
        s.reads = [...new Map(s.reads).set(change.key, change)];
        break;
      case "activity": {
        const byId = new Map(s.activity.map((a) => [a.paneId, a]));
        for (const row of change.rows) byId.set(row.paneId, row);
        s.activity = [...byId.values()];
        break;
      }
      case "prompt":
        s.prompts = addPrompt(s.prompts, change.text);
        break;
      case "clearPrompts":
        s.prompts = [];
        break;
      case "clearMessages":
        for (const row of s.activity) row.lastMessage = null;
        break;
    }
    localStorage.setItem("desktop.demo", JSON.stringify(s));
  });
  pending = result.catch(() => {});
  return result;
}
export const addPrompt = (old: string[], text: string) =>
  [text, ...old.filter((x) => x !== text)].slice(0, 50);
export async function cacheSize(host: Host) {
  await pending;
  return native ? invoke<number>("cache_size", { host: connection(host) }) : 0;
}
