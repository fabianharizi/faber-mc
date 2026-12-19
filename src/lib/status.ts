// How each server status looks: dot color and words. Status is never shown
// by color alone; there's always a word next to the dot.
import type { ServerStatus } from "@/api/servers";

export const STATUS_DOT: Record<ServerStatus, string> = {
  stopped: "bg-grey-dot",
  installing: "bg-amber animate-pulse",
  starting: "bg-amber animate-pulse",
  running: "bg-green-bright",
  stopping: "bg-amber animate-pulse",
  crashed: "bg-red-bright",
};

export const STATUS_LABEL: Record<ServerStatus, string> = {
  stopped: "Stopped",
  installing: "Installing",
  starting: "Starting",
  running: "Running",
  stopping: "Stopping",
  crashed: "Crashed",
};
