// Nudges for servers that are shared on the internet (playit.gg or port
// forwarding): a warning when cracked players are allowed, and an offer to
// turn the whitelist on. Shown above the address bar until handled or closed.
import { useState, type ReactNode } from "react";
import { ShieldAlertIcon, ShieldIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  useDismissNotice,
  useProperties,
  useRuntime,
  useSetProperties,
  useSetWhitelistEnabled,
} from "@/api/queries";
import { isActive, type ServerConfig } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { cn } from "@/lib/utils";
import WhitelistDialog from "./WhitelistDialog";

export default function SecurityNotice({ server }: { server: ServerConfig }) {
  const props = useProperties(server.id);
  const runtime = useRuntime(server.id);
  const dismiss = useDismissNotice();
  const setProperties = useSetProperties();
  const setWhitelist = useSetWhitelistEnabled(server.id);
  const [editingList, setEditingList] = useState(false);

  const value = (key: string) => props.data?.values.find((p) => p.key === key)?.value;
  const isPublic = server.sharing === "playit" || server.sharing === "portForward";
  const dismissed = (notice: string) => server.dismissedNotices.includes(notice);
  const close = (notice: string) => dismiss.mutate({ id: server.id, notice });

  const dialog = (
    <WhitelistDialog server={server} open={editingList} onOpenChange={setEditingList} />
  );
  if (!isPublic || !props.data) return dialog;

  if (value("online-mode") === "false" && !dismissed("cracked")) {
    return (
      <>
        <Notice
          tone="warn"
          title="Cracked players are allowed on a server open to the internet"
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={setProperties.isPending}
                onClick={() =>
                  setProperties.mutate(
                    { id: server.id, changes: [{ key: "online-mode", value: "true" }] },
                    {
                      onSuccess: () =>
                        isActive(runtime.status) &&
                        toast("Restart the server to apply it", {
                          description: "Until then, cracked players can still join.",
                        }),
                      onError: (e) => toast.error(errorMessage(e)),
                    },
                  )
                }
              >
                Turn off cracked players
              </Button>
              <Button variant="ghost" size="sm" onClick={() => close("cracked")}>
                I understand
              </Button>
            </>
          }
        >
          Anyone who has the address can join as you or an operator and get their rights. The
          whitelist can't stop this, because names aren't checked.
        </Notice>
        {dialog}
      </>
    );
  }

  if (value("white-list") !== "true" && !dismissed("whitelist")) {
    return (
      <>
        <Notice
          tone="info"
          title="Anyone with the address can join"
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={setWhitelist.isPending}
                onClick={() =>
                  setWhitelist.mutate(true, {
                    onSuccess: () => setEditingList(true),
                    onError: (e) => toast.error(errorMessage(e)),
                  })
                }
              >
                Turn on the whitelist
              </Button>
              <Button variant="ghost" size="sm" onClick={() => close("whitelist")}>
                Not now
              </Button>
            </>
          }
        >
          Turn on the whitelist so only players you add can join.
        </Notice>
        {dialog}
      </>
    );
  }
  return dialog;
}

function Notice({
  tone,
  title,
  actions,
  children,
}: {
  tone: "warn" | "info";
  title: string;
  actions: ReactNode;
  children: ReactNode;
}) {
  const Icon = tone === "warn" ? ShieldAlertIcon : ShieldIcon;
  return (
    <div
      role="status"
      className={cn(
        "border-border-bar flex flex-wrap items-center gap-x-5 gap-y-2 border-t px-10 py-3",
        tone === "warn" ? "bg-amber-bg text-amber-text" : "bg-bar",
      )}
    >
      <Icon className={cn("size-5 shrink-0", tone === "warn" ? "text-amber" : "text-green-text")} />
      <div className="flex min-w-0 flex-1 flex-col text-[13px]">
        <b>{title}</b>
        <span className={tone === "warn" ? "" : "text-muted-foreground"}>{children}</span>
      </div>
      <div className="flex gap-2">{actions}</div>
    </div>
  );
}
