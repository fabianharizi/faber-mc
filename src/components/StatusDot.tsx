import type { ServerStatus } from "@/api/servers";
import { STATUS_DOT } from "@/lib/status";
import { cn } from "@/lib/utils";

export default function StatusDot({
  status,
  className,
}: {
  status: ServerStatus;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[status], className)}
    />
  );
}
