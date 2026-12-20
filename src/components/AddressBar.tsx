// The "how friends join" strip: the address, the big green COPY ADDRESS
// button and the sharing status. Sharing (playit.gg, port forwarding, LAN)
// arrives in Step 4; until then the address only works on this computer.
import type { ReactNode } from "react";
import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ServerConfig } from "@/api/servers";
import { serverAddress, useCopy } from "@/lib/address";
import { cn } from "@/lib/utils";

export function AddressLabel({ server }: { server: ServerConfig }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">Join from this computer</span>
      <span className="cursor-text truncate font-mono text-[15px] select-text">
        {serverAddress(server)}
      </span>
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
  const { copied, copy } = useCopy();
  return (
    <div
      className={cn(
        "bg-rail border-border-bar flex flex-wrap items-center justify-between gap-5 border-t px-10 py-4",
        className,
      )}
    >
      <AddressLabel server={server} />
      <Button variant="green" size="play" onClick={() => copy(serverAddress(server))}>
        {copied ? (
          <>
            <CheckIcon className="size-5" /> Copied
          </>
        ) : (
          "Copy address"
        )}
      </Button>
      <SharingStatus>Not shared yet</SharingStatus>
    </div>
  );
}

function SharingStatus({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground flex items-center gap-2 text-[13px]">
      <span aria-hidden className="bg-grey-dot size-2 rounded-full" />
      {children}
    </span>
  );
}
