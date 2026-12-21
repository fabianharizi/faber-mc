// Port forwarding help for one server: what the router said, the values to
// enter when forwarding by hand, Windows Firewall, and a test from outside.
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { keys, useFirewallStatus, usePortForward, useRuntime, useSetSharing } from "@/api/queries";
import { api, isActive, type ServerConfig } from "@/api/servers";
import { errorMessage } from "@/api/errors";

export default function PortForwardDialog({
  server,
  address,
  open,
  onOpenChange,
}: {
  server: ServerConfig;
  /** The address players outside use, if known. */
  address: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const runtime = useRuntime(server.id);
  const active = isActive(runtime.status);
  const forward = usePortForward().data?.servers[server.id];
  const setSharing = useSetSharing();
  const phase = active ? (forward?.phase ?? "checking") : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Port forwarding</DialogTitle>
          <DialogDescription>
            Friends connect straight to this computer through your router, on port {server.port}.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 text-sm">
          {phase === null && (
            <p>
              When the server starts, Faber asks your router to open port {server.port} (UPnP) and
              closes it again when the server stops.
            </p>
          )}
          {phase === "checking" && (
            <p className="text-muted-foreground flex items-center gap-2">
              <Loader2Icon className="size-4 animate-spin" /> Asking your router…
            </p>
          )}
          {phase === "open" && (
            <p className="flex items-start gap-2">
              <CheckIcon className="text-green-text mt-0.5 size-4 shrink-0" />
              Your router opened port {server.port} for this server. It closes again when the server
              stops.
            </p>
          )}
          {phase === "error" && <p className="text-red-soft">{forward?.detail}</p>}

          {phase === "blocked" && (
            <div className="flex flex-col gap-3">
              <p>
                Your router's outside address is{" "}
                <span className="font-mono">{forward?.routerIp}</span>, which isn't a public one.
                Your internet provider probably shares one address between many customers (CGNAT),
                or there's a second router in front of yours. Players outside can't reach this
                computer directly, whatever you set up.
              </p>
              <p>playit.gg works on any network.</p>
              <div>
                <Button
                  variant="green"
                  disabled={setSharing.isPending}
                  onClick={() =>
                    setSharing.mutate(
                      { id: server.id, sharing: "playit" },
                      {
                        onSuccess: () => onOpenChange(false),
                        onError: (e) => toast.error(errorMessage(e)),
                      },
                    )
                  }
                >
                  Switch to playit.gg
                </Button>
              </div>
            </div>
          )}

          {phase === "manual" && (
            <div className="flex flex-col gap-3">
              <p>
                {forward?.detail} You can forward the port by hand instead. It's set up once and
                stays open, even when the server is stopped.
              </p>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5">
                <li>
                  Open your router's settings in a browser. It's usually at{" "}
                  <span className="font-mono">192.168.0.1</span> or{" "}
                  <span className="font-mono">192.168.1.1</span>, and the login is often printed on
                  the router.
                </li>
                <li>
                  Find "Port forwarding". Some routers call it "Virtual server", "NAT" or "Port
                  mapping".
                </li>
                <li>Add a rule with these values, then save:</li>
              </ol>
              <dl className="bg-card grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded p-3.5">
                <Value name="Protocol">TCP</Value>
                <Value name="Outside port">{server.port}</Value>
                <Value name="Inside port">{server.port}</Value>
                <Value name="Device / IP address">{forward?.localIp ?? "this computer"}</Value>
              </dl>
              <p className="text-muted-foreground text-xs">
                Some routers give this computer a new local address now and then. If forwarding
                stops working, check the IP above, or reserve it in your router ("DHCP
                reservation").
              </p>
            </div>
          )}

          <FirewallRow port={server.port} />
          {active && address && phase !== "blocked" && <ReachabilityTest address={address} />}

          {address && phase !== "blocked" && (
            <p className="text-muted-foreground text-xs">
              Your home IP address can change. If friends suddenly can't join, give them the new
              address from the server page.
            </p>
          )}
        </div>

        <DialogFooter>
          {phase !== null && phase !== "checking" && phase !== "open" && (
            <Button variant="outline" onClick={() => void api.portForwardRetry(server.id)}>
              Ask the router again
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Value({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="cursor-text font-mono select-text">{children}</dd>
    </>
  );
}

/** Windows only: add an inbound rule so the firewall doesn't block players. */
function FirewallRow({ port }: { port: number }) {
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
            : "Windows may block players from outside. Allowing the port needs admin rights once."}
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

/** Ask an outside service to connect, like a friend would. Only on click. */
function ReachabilityTest({ address }: { address: string }) {
  const [state, setState] = useState<"idle" | "testing" | "ok" | "fail">("idle");
  const [error, setError] = useState<string | null>(null);

  const test = () => {
    setState("testing");
    setError(null);
    api.checkReachable(address).then(
      (ok) => setState(ok ? "ok" : "fail"),
      (e: unknown) => {
        setState("idle");
        setError(errorMessage(e));
      },
    );
  };

  return (
    <div className="bg-card flex flex-col gap-2 rounded p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <b>Test from the internet</b>
          <span className="text-muted-foreground text-xs">
            Asks mcsrvstat.us to connect to {address}, like a friend would.
          </span>
        </div>
        <Button variant="outline" size="sm" disabled={state === "testing"} onClick={test}>
          {state === "testing" && <Loader2Icon className="animate-spin" />}
          {state === "testing" ? "Testing…" : "Test"}
        </Button>
      </div>
      {state === "ok" && (
        <p className="text-green-text text-xs font-bold">It works: friends can join.</p>
      )}
      {state === "fail" && (
        <p className="text-red-soft text-xs">
          Couldn't reach the server from outside. Check the port forwarding rule and the firewall,
          then test again. (Results can be up to a few minutes old.)
        </p>
      )}
      {error && <p className="text-red-soft text-xs">{error}</p>}
    </div>
  );
}
