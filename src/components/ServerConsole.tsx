import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { SendIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useServerLog } from "@/api/events";
import { errorMessage } from "@/api/errors";
import { api } from "@/api/servers";

/** Live console output plus a command box (↑/↓ walk through earlier commands). */
export default function ServerConsole({ id, canSend }: { id: string; canSend: boolean }) {
  const lines = useServerLog(id);
  const outputRef = useRef<HTMLPreElement>(null);
  // Follow new output only while the user is at the bottom, so scrolling up
  // to read something isn't interrupted.
  const atBottom = useRef(true);
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = outputRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  function onScroll() {
    const el = outputRef.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const sent = command.trim();
    if (!sent) return;
    setCommand("");
    setHistoryIndex(null);
    setHistory((h) => [...h.filter((c) => c !== sent), sent].slice(-50));
    atBottom.current = true;
    api.sendCommand(id, sent).catch((err) => toast.error(errorMessage(err)));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (history.length === 0) return;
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
    <div className="space-y-2">
      <pre
        ref={outputRef}
        onScroll={onScroll}
        className="bg-muted/50 h-80 overflow-y-auto rounded-md border p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap"
      >
        {lines.length > 0 ? (
          lines.join("\n")
        ) : (
          <span className="text-muted-foreground">
            Console output appears here once the server starts.
          </span>
        )}
      </pre>
      <form onSubmit={submit} className="flex gap-2">
        <Input
          className="font-mono"
          placeholder={
            canSend
              ? "Type a command, e.g. say Hello or op Steve"
              : "Start the server to send commands"
          }
          value={command}
          disabled={!canSend}
          onChange={(e) => {
            setCommand(e.target.value);
            setHistoryIndex(null);
          }}
          onKeyDown={onKeyDown}
        />
        <Button type="submit" variant="outline" disabled={!canSend || !command.trim()}>
          <SendIcon />
          Send
        </Button>
      </form>
    </div>
  );
}
