import { Badge } from "@/components/ui/badge";
import type { ServerStatus } from "@/api/servers";
import { cn } from "@/lib/utils";

const LABELS: Record<ServerStatus, string> = {
  stopped: "Stopped",
  installing: "Installing",
  starting: "Starting",
  running: "Running",
  stopping: "Stopping",
  crashed: "Crashed",
};

const DOTS: Record<ServerStatus, string> = {
  stopped: "bg-muted-foreground/50",
  installing: "bg-amber-500 animate-pulse",
  starting: "bg-amber-500 animate-pulse",
  running: "bg-emerald-500",
  stopping: "bg-amber-500 animate-pulse",
  crashed: "bg-destructive",
};

export default function StatusBadge({ status }: { status: ServerStatus }) {
  return (
    <Badge variant={status === "crashed" ? "destructive" : "outline"} className="gap-1.5">
      <span className={cn("size-2 rounded-full", DOTS[status])} />
      {LABELS[status]}
    </Badge>
  );
}
