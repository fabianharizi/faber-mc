import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { ServerConfig } from "@/api/servers";

export function serverAddress(server: ServerConfig) {
  return `localhost:${server.port}`;
}

/** Copy text, then report "copied" for a moment. */
export function useCopy() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => toast.error("Couldn't copy to the clipboard"),
    );
  return { copied, copy };
}
