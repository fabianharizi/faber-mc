// LAN sharing help: the firewall is the usual reason other devices on the
// network can't connect.
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ServerConfig } from "@/api/servers";
import FirewallRow from "./FirewallRow";

export default function LanDialog({
  server,
  open,
  onOpenChange,
}: {
  server: ServerConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Local network</DialogTitle>
          <DialogDescription>
            Players on the same Wi-Fi or network join with the address shown. Nothing is opened to
            the internet.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          If they can't connect, Windows Firewall is usually blocking them. Allow port {server.port}{" "}
          once and it stays allowed.
        </p>
        <FirewallRow port={server.port} />
      </DialogContent>
    </Dialog>
  );
}
