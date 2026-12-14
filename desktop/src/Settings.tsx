import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { listModeTitle, LIST_MODES } from "@/lib/listModes";
import { decodeDoingHours, decodeRecentLimit, type ThemePreference } from "@/lib/settings";
import { cacheSize, fonts, sizes, type Options, type SetOption } from "./storage";
import type { Host } from "./host";
import { version } from "../package.json";

export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const before = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <dialog ref={ref} onCancel={close} aria-label={title}>
      <div className="bar">
        <h2>{title}</h2>
        <button aria-label="Close" className="icon" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

const themes: ThemePreference[] = ["system", "light", "dark"];
export function Settings({
  host,
  options: o,
  set,
  close,
  clear,
  server,
  promptCount,
}: {
  host: Host;
  options: Options;
  set: SetOption;
  close: () => void;
  clear: (kind: "clearMessages" | "clearPrompts") => Promise<void>;
  server?: string | null;
  promptCount: number;
}) {
  const [bytes, setBytes] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, ask] = useState<"clearMessages" | "clearPrompts">();
  useEffect(() => {
    void cacheSize(host).then(setBytes, (e) => setError(String(e)));
  }, [host]);
  async function remove(kind: "clearMessages" | "clearPrompts") {
    const history = kind === "clearPrompts";
    ask(undefined);
    setBusy(true);
    try {
      await clear(kind);
      if (!history) setBytes(0);
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function choice<T extends string | number>(
    name: string,
    value: T,
    choices: readonly T[],
    change: (v: T) => void,
    label = (v: T) => String(v)
  ) {
    return (
      <label>
        {name}
        <select value={value} onChange={(e) => change(choices[e.target.selectedIndex]!)}>
          {choices.map((item) => (
            <option key={item} value={item}>
              {label(item)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function check(
    key: "showToolActivity" | "showThinking" | "returnSends" | "showSidechain",
    name: string
  ) {
    return (
      <label>
        {name}
        <input type="checkbox" checked={o[key]} onChange={(e) => set(key, e.target.checked)} />
      </label>
    );
  }
  const title = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
  return (
    <Sheet title="Settings" close={close}>
      <div className="preferences">
        <h3>Appearance</h3>
        {choice("Appearance", o.themePreference, themes, (v) => set("themePreference", v), title)}
        {choice("Text size", o.fontSize, sizes, (v) => set("fontSize", v))}
        <h3>Conversations</h3>
        {check("showToolActivity", "Tool activity")}
        {check("showThinking", "Thinking")}
        {check("showSidechain", "Subagents")}
        {check("returnSends", "Return sends")}
        <p>
          {o.returnSends
            ? "Shift-Return starts a new line."
            : "Command-Return or Ctrl-Return sends."}
        </p>
        <h3>Sidebar</h3>
        {choice("List mode", o.listMode, LIST_MODES, (v) => set("listMode", v), listModeTitle)}
        <label>
          Working · hours
          <input
            type="number"
            min="0"
            defaultValue={o.doingHours}
            onBlur={(e) => {
              const n = decodeDoingHours(e.target.value);
              e.target.value = String(n);
              set("doingHours", n);
            }}
          />
        </label>
        <label>
          Recently · chats
          <input
            type="number"
            min="0"
            defaultValue={o.recentLimit}
            onBlur={(e) => {
              const n = decodeRecentLimit(e.target.value);
              e.target.value = String(n);
              set("recentLimit", n);
            }}
          />
        </label>
        <h3>Terminal</h3>
        {choice("Font", o.terminalFont, fonts, (v) => set("terminalFont", v))}
        {choice("Font size", o.terminalSize, sizes, (v) => set("terminalSize", v))}
        {choice("Terminal theme", o.terminalTheme, themes, (v) => set("terminalTheme", v), title)}
        <h3>Storage · {host}</h3>
        <p>
          Cached messages: {bytes === undefined ? "…" : `${bytes.toLocaleString()} bytes`} ·{" "}
          {promptCount} saved prompts
        </p>
        <button disabled={busy || !bytes} onClick={() => ask("clearMessages")}>
          Clear cached messages
        </button>
        <button disabled={busy || !promptCount} onClick={() => ask("clearPrompts")}>
          Clear prompt history
        </button>
        {confirm && (
          <div role="group">
            <p>
              {confirm === "clearMessages"
                ? "Clear locally cached messages and return to the list? Text drafts are kept, but you’ll need to reattach images. Original transcripts and processes stay on the host."
                : "Clear sent prompt history on this computer?"}
            </p>
            <button onClick={() => ask(undefined)}>Cancel</button>
            <button onClick={() => void remove(confirm)}>Confirm clear</button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <h3>About</h3>
        <p>
          HerdrChat Desktop {version} · {navigator.platform}
          {server && ` · Herdr ${server}`}
        </p>
      </div>
    </Sheet>
  );
}
