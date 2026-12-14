import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { ChevronLeft } from "lucide-react";
import "@xterm/xterm/css/xterm.css";
import type { Options } from "./storage";
import type { Host, Row } from "./host";

export default function TerminalPane({
  row,
  host,
  back,
  options,
  dark,
}: {
  options: Options;
  dark: boolean;
  row: Row;
  host: Host;
  back: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const fitter = useRef<FitAddon | null>(null);
  const light = options.terminalTheme === "system" ? !dark : options.terminalTheme === "light";
  const instance = useRef<Terminal | null>(null);
  const [target] = useState(row.target);
  const [status, setStatus] = useState(host === "Demo" ? "Demo" : "Connecting…");
  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true,
      screenReaderMode: true,
    });
    instance.current = term;
    const fit = new FitAddon();
    fitter.current = fit;
    term.loadAddon(fit);
    term.open(element.current!);
    fit.fit();
    term.focus();
    let disposed = false;
    let connected = false;
    if (host === "Demo") {
      term.writeln("Demo terminal · local commands are disabled.");
      term.write("$ ");
      term.onData((data) => term.write(data === "\r" ? "\r\n$ " : data));
      const observer = new ResizeObserver(() => fit.fit());
      observer.observe(element.current!);
      return () => {
        observer.disconnect();
        instance.current = null;
        term.dispose();
      };
    }
    const output = new Channel<number[]>();
    const id = output.id;
    function dimensions() {
      return { cols: term.cols, rows: term.rows };
    }
    function error(e: unknown) {
      if (!disposed) setStatus(String(e));
    }
    const observer = new ResizeObserver(() => {
      if (!element.current?.clientWidth) return;
      fit.fit();
      if (connected) void invoke("resize_terminal", { id, ...dimensions() }).catch(error);
    });
    observer.observe(element.current!);
    output.onmessage = (bytes) => {
      if (disposed) return;
      if (bytes.length) term.write(new Uint8Array(bytes));
      else {
        connected = false;
        setStatus("Disconnected");
      }
    };
    async function attach() {
      await invoke("open_terminal", { target, output, ...dimensions() });
      if (disposed) {
        await invoke("close_terminal", { id });
        return;
      }
      connected = true;
      setStatus("Connected");
      term.onData((text) => {
        if (connected) void invoke("write_terminal", { id, text }).catch(error);
      });
    }
    void attach().catch(error);
    return () => {
      disposed = true;
      observer.disconnect();
      instance.current = null;
      term.dispose();
      void invoke("close_terminal", { id }).catch(error);
    };
  }, [host, target]);
  useEffect(() => {
    const term = instance.current;
    if (!term || !element.current) return;
    const css = getComputedStyle(element.current);
    const background = css.getPropertyValue("--term-bg").trim();
    const foreground = css.getPropertyValue("--ink").trim();
    term.options = {
      fontFamily: `${options.terminalFont},monospace`,
      fontSize: options.terminalSize,
      theme: { background, foreground, cursor: foreground },
    };
    fitter.current?.fit();
  }, [light, options.terminalFont, options.terminalSize]);
  return (
    <div className="pane terminal" data-light={light}>
      <header className="bar">
        <button aria-label="Back" className="icon glass" onClick={back}>
          <ChevronLeft />
        </button>
        <span className="info">
          <strong>
            {row.title} · {row.context}
          </strong>
          <small role="status">{status}</small>
        </span>
      </header>
      <div ref={element} className="xterm-host" />
    </div>
  );
}
