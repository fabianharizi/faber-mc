// The live console: colored output, quick commands and a command prompt.
// Design: docs/design/screens/03-server-console.png.
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useServerLog } from "@/api/events";
import { errorMessage } from "@/api/errors";
import { api } from "@/api/servers";
import { cn } from "@/lib/utils";
import { useServerTab } from "./context";

type Kind = "normal" | "good" | "warn" | "error" | "command";

const KIND_CLASS: Record<Kind, string> = {
  normal: "text-soft",
  good: "text-green-text",
  warn: "text-amber",
  error: "text-red-bright",
  command: "text-[#8fc7ff]",
};

// Vanilla and Fabric: `[16:02:11] [Server thread/INFO]: message`
const VANILLA_LINE = /^\[(\d{2}:\d{2}:\d{2})\] \[[^\]]*?\/([A-Z]+)\]: ?(.*)$/;
// Paper: `[16:02:11 INFO]: message`
const PAPER_LINE = /^\[(\d{2}:\d{2}:\d{2}) ([A-Z]+)\]: ?(.*)$/;
// Color codes some servers write even into a pipe.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

/** Split a console line into time and message, and pick its color. */
function parseLine(raw: string): { time: string; message: string; kind: Kind } {
  const line = raw.replace(ANSI, "");
  if (line.startsWith("> ")) return { time: "", message: line, kind: "command" };
  const match = VANILLA_LINE.exec(line) ?? PAPER_LINE.exec(line);
  const [time, level, message] = match ? [match[1], match[2], match[3]] : ["", "", line];
  let kind: Kind = "normal";
  if (level === "ERROR" || level === "FATAL") kind = "error";
  else if (level === "WARN") kind = "warn";
  else if (/^Done \(|joined the game$/.test(message.replace(/^System chat: /, ""))) kind = "good";
  return { time, message, kind };
}

/** Clicking one fills the prompt; the ones ending in a space need a name or text. */
const QUICK_COMMANDS = [
  "say ",
  "whitelist add ",
  "op ",
  "time set day",
  "weather clear",
  "save-all",
];

export default function ConsoleTab() {
  const { server, runtime } = useServerTab();
  const { lines, clear } = useServerLog(server.id);
  const running = runtime.status === "running";
  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = outputRef.current;
    if (el && autoScroll) el.scrollTop = el.scrollHeight;
  }, [lines, autoScroll]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const sent = command.trim();
    if (!sent) return;
    setCommand("");
    setHistoryIndex(null);
    setHistory((h) => [...h.filter((c) => c !== sent), sent].slice(-50));
    api.sendCommand(server.id, sent).catch((err) => toast.error(errorMessage(err)));
  }

  // ↑ and ↓ walk through earlier commands.
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || history.length === 0) return;
    e.preventDefault();
    let next: number | null;
    if (e.key === "ArrowUp") {
      next = historyIndex === null ? history.length - 1 : Math.max(0, historyIndex - 1);
    } else {
      next = historyIndex === null || historyIndex >= history.length - 1 ? null : historyIndex + 1;
    }
    setHistoryIndex(next);
    setCommand(next === null ? "" : history[next]);
  }

  return (
    <div className="bg-console border-border-bar flex h-[max(440px,calc(100vh-396px))] flex-col overflow-hidden rounded-md border">
      <div className="bg-bar border-border-bar text-muted-foreground flex flex-wrap items-center gap-3 border-b px-3.5 py-2.5 text-xs">
        <span className="flex items-center gap-1.5 font-extrabold tracking-[0.08em] uppercase">
          <span
            aria-hidden
            className={cn("size-1.75 rounded-full", running ? "bg-green-bright" : "bg-grey-dot")}
          />
          {running ? "Live" : "Offline"}
        </span>
        <span className="flex-1" />
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="accent-green"
          />
          Auto-scroll
        </label>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={clear}>
          Clear
        </Button>
      </div>

      <div
        ref={outputRef}
        role="log"
        aria-live="polite"
        className="flex flex-1 cursor-text flex-col gap-0.75 overflow-auto px-4 py-3.5 font-mono text-[12.5px] leading-[1.55] select-text"
      >
        {lines.length === 0 ? (
          <p className="text-faint m-auto font-sans text-sm">
            {running
              ? "Waiting for output…"
              : "Console output appears here once the server starts."}
          </p>
        ) : (
          <>
            {/* Pushes the first lines to the bottom, like a terminal. */}
            <div className="flex-1" />
            {lines.map((raw, i) => {
              const { time, message, kind } = parseLine(raw);
              return (
                <div key={i} className="flex gap-3 [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {time && <span className="shrink-0 text-[#7a7a7a]">{time}</span>}
                  <span className={KIND_CLASS[kind]}>{message}</span>
                </div>
              );
            })}
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-[#2a2a2a] px-3.5 pt-2.5">
        {QUICK_COMMANDS.map((quick) => (
          <button
            key={quick}
            type="button"
            disabled={!running}
            onClick={() => {
              setCommand(quick);
              inputRef.current?.focus();
            }}
            className="bg-app text-soft h-7.5 rounded-md border border-[#3a3a3a] px-2.5 font-mono text-xs hover:border-border-strong disabled:opacity-50"
          >
            {quick.trim()}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="flex gap-2.5 px-3.5 pt-3 pb-3.5">
        <label className="border-border-strong bg-rail flex h-11 flex-1 items-center gap-2.5 rounded-md border px-3.5 font-mono focus-within:border-ring">
          <span aria-hidden className="text-green-bright">
            &gt;
          </span>
          <span className="sr-only">Command</span>
          <input
            ref={inputRef}
            value={command}
            disabled={!running}
            placeholder={running ? "say Hello everyone" : "Start the server to send commands"}
            onChange={(e) => {
              setCommand(e.target.value);
              setHistoryIndex(null);
            }}
            onKeyDown={onKeyDown}
            className="placeholder:text-faint min-w-0 flex-1 bg-transparent text-[13px] outline-none disabled:cursor-not-allowed"
          />
        </label>
        <Button
          type="submit"
          size="xl"
          disabled={!running || !command.trim()}
          className="bg-white px-5 font-extrabold tracking-[0.06em] text-[#1b1b1b] uppercase hover:bg-white/85"
        >
          Send
        </Button>
      </form>
    </div>
  );
}
