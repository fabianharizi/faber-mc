// The "Logs" tab: past sessions and crash reports, with a plain-language
// explanation when Faber recognizes what went wrong, plus search and a level
// filter.
import { useMemo, useState } from "react";
import { RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ErrorState from "@/components/ErrorState";
import { useLogFile, useLogFiles } from "@/api/queries";
import type { LogFile } from "@/api/servers";
import { formatBytes } from "@/lib/format";
import { KIND_CLASS, parseLog } from "@/lib/logLines";
import { cn } from "@/lib/utils";
import { useServerTab } from "./context";

/** Drawing more lines than this at once makes the page sluggish. */
const SHOWN_LINES = 3000;

const LEVELS = [
  { id: "all", label: "All" },
  { id: "warn", label: "Warnings and errors" },
  { id: "error", label: "Errors" },
] as const;
type Level = (typeof LEVELS)[number]["id"];

function fileLabel(file: LogFile) {
  if (file.kind === "crash") return "Crash report";
  return file.path === "logs/latest.log" ? "Latest session" : "Session";
}

function when(ms: number) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function LogsTab() {
  const { server } = useServerTab();
  const files = useLogFiles(server.id);
  const [picked, setPicked] = useState<string | null>(null);
  // Newest first, so the latest session or crash is open by default.
  const path = picked ?? files.data?.[0]?.path ?? null;
  const content = useLogFile(server.id, path);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<Level>("all");

  const lines = useMemo(() => {
    const parsed = parseLog(content.data?.lines ?? []);
    const q = query.trim().toLowerCase();
    return parsed.filter(
      (l) =>
        (level === "all" || l.kind === "error" || (level === "warn" && l.kind === "warn")) &&
        (!q || l.message.toLowerCase().includes(q)),
    );
  }, [content.data, query, level]);
  const shown = lines.slice(-SHOWN_LINES);

  const refresh = () => {
    void files.refetch();
    void content.refetch();
  };

  if (files.error) return <ErrorState error={files.error} onRetry={() => files.refetch()} />;
  if (files.data?.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No logs yet. They appear here after the server has run.
      </p>
    );
  }

  return (
    <div className="flex h-[max(440px,calc(100vh-396px))] gap-4">
      <nav
        aria-label="Log files"
        className="bg-card flex w-60 shrink-0 flex-col gap-0.5 overflow-y-auto rounded-md p-1.5"
      >
        {files.data?.map((f) => (
          <button
            key={f.path}
            type="button"
            aria-current={f.path === path}
            onClick={() => setPicked(f.path)}
            className={cn(
              "flex flex-col rounded px-3 py-2 text-left transition-colors",
              f.path === path ? "bg-tile" : "hover:bg-card-hover",
            )}
          >
            <span
              className={cn(
                "flex items-center gap-1.5 text-[13px] font-bold",
                f.kind === "crash" && "text-red-soft",
              )}
            >
              {f.kind === "crash" && <TriangleAlertIcon className="size-3.5" />}
              {fileLabel(f)}
            </span>
            <span className="text-muted-foreground text-xs">
              {when(f.modifiedAt)} · {formatBytes(f.sizeBytes)}
            </span>
          </button>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {content.data?.diagnosis && (
          <div className="bg-amber-bg border-amber text-amber-text flex gap-2.5 rounded border-l-4 px-3.5 py-3 text-[13px] leading-snug">
            <TriangleAlertIcon className="text-amber mt-0.5 size-4 shrink-0" />
            <div className="flex flex-col gap-0.5">
              <b>{content.data.diagnosis.title}</b>
              <span>{content.data.diagnosis.detail}</span>
            </div>
          </div>
        )}

        <div className="bg-console border-border-bar flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border">
          <div className="bg-bar border-border-bar flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
            <Input
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-7 max-w-56 text-xs"
            />
            <div className="flex gap-1" role="radiogroup" aria-label="Show">
              {LEVELS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={level === l.id}
                  onClick={() => setLevel(l.id)}
                  className={cn(
                    "rounded px-2 py-1 font-bold",
                    level === l.id
                      ? "bg-tile text-white"
                      : "text-muted-foreground hover:text-white",
                  )}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <span className="text-muted-foreground flex-1 text-right">
              {lines.length.toLocaleString()} lines
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh"
              title="Refresh"
              onClick={refresh}
            >
              <RefreshCwIcon />
            </Button>
          </div>

          <div className="flex flex-1 cursor-text flex-col gap-0.75 overflow-auto px-4 py-3 font-mono text-[12.5px] leading-[1.55] select-text">
            {content.error ? (
              <ErrorState error={content.error} onRetry={() => content.refetch()} />
            ) : (
              <>
                {(content.data?.truncated || lines.length > shown.length) && (
                  <p className="text-faint font-sans text-xs">
                    Showing the last {shown.length.toLocaleString()} lines. Search to find older
                    ones, or open the file from the server folder.
                  </p>
                )}
                {shown.map((l, i) => (
                  <div key={i} className="flex gap-3 [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {l.time && <span className="shrink-0 text-[#7a7a7a]">{l.time}</span>}
                    <span className={KIND_CLASS[l.kind]}>{l.message}</span>
                  </div>
                ))}
                {content.data && shown.length === 0 && (
                  <p className="text-faint m-auto font-sans text-sm">Nothing matches.</p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
