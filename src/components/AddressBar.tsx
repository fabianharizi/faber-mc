// The "how friends join" strip: the address, the big green button and the
// sharing status. What it shows depends on the server's sharing method
// (see useShareInfo).
import { useState } from "react";
import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ServerConfig } from "@/api/servers";
import ChangeSharingDialog from "@/components/sharing/ChangeSharingDialog";
import ConnectPlayitDialog from "@/components/sharing/ConnectPlayitDialog";
import LanDialog from "@/components/sharing/LanDialog";
import PortForwardDialog from "@/components/sharing/PortForwardDialog";
import { useShareInfo, type ShareInfo, type ShareTone } from "@/components/sharing/shareInfo";
import { useCopy } from "@/lib/address";
import { cn } from "@/lib/utils";

export function AddressLabel({ info }: { info: ShareInfo }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">{info.label}</span>
      {info.address ? (
        <span className="cursor-text truncate font-mono text-[15px] select-text">
          {info.address}
        </span>
      ) : (
        <span className="text-muted-foreground text-[15px]">No address yet</span>
      )}
    </div>
  );
}

/** Bottom bar of the server page. */
export default function AddressBar({
  server,
  className,
}: {
  server: ServerConfig;
  className?: string;
}) {
  const info = useShareInfo(server);
  const { copied, copy } = useCopy();
  const [changing, setChanging] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [helping, setHelping] = useState(false);

  return (
    <div
      className={cn(
        "bg-rail border-border-bar flex flex-wrap items-center justify-between gap-5 border-t px-10 py-4",
        className,
      )}
    >
      <AddressLabel info={info} />

      {info.action === "share" ? (
        <Button variant="green" size="play" onClick={() => setChanging(true)}>
          Share server
        </Button>
      ) : info.action === "connectPlayit" ? (
        <Button variant="green" size="play" onClick={() => setConnecting(true)}>
          Connect playit.gg
        </Button>
      ) : (
        <Button
          variant="green"
          size="play"
          disabled={!info.address}
          onClick={() => info.address && copy(info.address)}
        >
          {copied ? (
            <>
              <CheckIcon className="size-5" /> Copied
            </>
          ) : (
            "Copy address"
          )}
        </Button>
      )}

      <div className="flex items-center gap-3">
        <SharingStatus tone={info.tone}>{info.status}</SharingStatus>
        {info.help && (
          <Button variant="ghost" size="sm" onClick={() => setHelping(true)}>
            {info.help === "lan" ? "Firewall" : "Setup"}
          </Button>
        )}
        {server.sharing && (
          <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>
            Change
          </Button>
        )}
      </div>

      <ChangeSharingDialog
        server={server}
        open={changing}
        onOpenChange={setChanging}
        onNeedsPlayit={() => setConnecting(true)}
      />
      <ConnectPlayitDialog open={connecting} onOpenChange={setConnecting} />
      {info.help === "portForward" && (
        <PortForwardDialog
          server={server}
          address={info.address}
          open={helping}
          onOpenChange={setHelping}
        />
      )}
      {info.help === "lan" && (
        <LanDialog server={server} open={helping} onOpenChange={setHelping} />
      )}
    </div>
  );
}

const DOT: Record<ShareTone, string> = {
  good: "bg-green-bright",
  busy: "bg-amber animate-pulse",
  warn: "bg-red-bright",
  off: "bg-grey-dot",
};

export function SharingStatus({ tone, children }: { tone: ShareTone; children: string }) {
  return (
    <span
      className={cn(
        "flex max-w-80 items-center gap-2 text-[13px]",
        tone === "warn" ? "text-red-soft" : "text-muted-foreground",
      )}
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[tone])} />
      {children}
    </span>
  );
}
