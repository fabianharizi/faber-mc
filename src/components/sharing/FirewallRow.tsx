// Windows only: add an inbound firewall rule for the server's port, so
// Windows doesn't block players on other devices.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { keys, useFirewallStatus } from "@/api/queries";
import { api } from "@/api/servers";
import { errorMessage } from "@/api/errors";

/** Renders nothing outside Windows. */
export default function FirewallRow({ port }: { port: number }) {
  const client = useQueryClient();
  const status = useFirewallStatus(port);
  const [busy, setBusy] = useState(false);
  if (status.data === null || status.data === undefined) return null;

  const allow = () => {
    setBusy(true);
    api
      .allowFirewall(port)
      .then(() => {
        toast.success(`Windows Firewall now allows port ${port}`);
        return client.invalidateQueries({ queryKey: keys.firewall(port) });
      })
      .catch((e: unknown) => toast.error(errorMessage(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="bg-card flex flex-wrap items-center justify-between gap-3 rounded p-3.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <b>Windows Firewall</b>
        <span className="text-muted-foreground text-xs">
          {status.data
            ? `Players are allowed in on port ${port}.`
            : "Windows may block players on other devices. Allowing the port needs admin rights once."}
        </span>
      </div>
      {status.data ? (
        <span className="text-green-text flex items-center gap-1.5 text-xs font-bold">
          <CheckIcon className="size-4" /> Allowed
        </span>
      ) : (
        <Button variant="outline" size="sm" disabled={busy} onClick={allow}>
          Allow through firewall
        </Button>
      )}
    </div>
  );
}
