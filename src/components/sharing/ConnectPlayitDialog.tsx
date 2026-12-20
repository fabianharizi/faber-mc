// Linking a playit.gg account: we open playit.gg in the browser, the user
// logs in and approves Faber, and the backend picks up the key by itself.
// This dialog only follows along (see `claim` in PlayitView).
import { useEffect, useRef } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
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
import { usePlayit } from "@/api/queries";
import { api } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { useCopy } from "@/lib/address";

export default function ConnectPlayitDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: playit } = usePlayit();
  const claim = playit?.claim;
  const phase = claim?.phase ?? "idle";
  const { copied, copy } = useCopy();

  const start = () => api.playitConnect().catch((e: unknown) => toast.error(errorMessage(e)));

  // Start when the dialog opens (unless already linked).
  const started = useRef(false);
  useEffect(() => {
    if (!open) {
      started.current = false;
      return;
    }
    if (started.current || playit?.connected) return;
    started.current = true;
    void start();
  }, [open, playit?.connected]);

  // Linked: close after a moment so the user sees the tick.
  useEffect(() => {
    if (!open || phase !== "done") return;
    const timer = setTimeout(() => onOpenChange(false), 1200);
    return () => clearTimeout(timer);
  }, [open, phase, onOpenChange]);

  const close = (next: boolean) => {
    if (!next && ["waitingForVisit", "waitingForApproval", "finishing"].includes(phase)) {
      void api.playitCancelConnect();
    }
    onOpenChange(next);
  };

  const waiting = phase === "waitingForVisit" || phase === "waitingForApproval";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect playit.gg</DialogTitle>
          <DialogDescription>
            playit.gg gives your server a short address friends can join from anywhere. It's free.
          </DialogDescription>
        </DialogHeader>

        <div className="bg-card flex flex-col gap-3 rounded p-4 text-sm">
          {(phase === "idle" || waiting || phase === "finishing") && (
            <Step busy>
              {phase === "waitingForApproval"
                ? "Log in or sign up on playit.gg, then approve Faber."
                : phase === "finishing"
                  ? "Finishing up…"
                  : "We opened playit.gg in your browser. Log in or sign up, then approve Faber."}
            </Step>
          )}
          {phase === "done" && (
            <Step>
              <span className="text-green-text font-bold">Connected.</span> Your servers can now use
              playit.gg.
            </Step>
          )}
          {phase === "rejected" && (
            <p className="text-red-soft">
              You declined on playit.gg. Try again if that was a mistake.
            </p>
          )}
          {phase === "failed" && (
            <p className="text-red-soft">{claim?.error ?? "Something went wrong."}</p>
          )}

          {waiting && claim?.url && (
            <div className="text-muted-foreground flex flex-col gap-1.5 text-xs">
              Didn't see the page?
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void openUrl(claim.url!)}>
                  Open it again
                </Button>
                <Button size="sm" variant="outline" onClick={() => copy(claim.url!)}>
                  {copied && <CheckIcon />}
                  {copied ? "Copied" : "Copy the link"}
                </Button>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          {(phase === "rejected" || phase === "failed") && (
            <Button variant="green" onClick={() => void start()}>
              Try again
            </Button>
          )}
          <Button variant="outline" onClick={() => close(false)}>
            {phase === "done" ? "Done" : "Cancel"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Step({ busy, children }: { busy?: boolean; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2.5">
      {busy ? (
        <Loader2Icon className="text-muted-foreground mt-0.5 size-4 shrink-0 animate-spin" />
      ) : (
        <CheckIcon className="text-green-text mt-0.5 size-4 shrink-0" />
      )}
      <span>{children}</span>
    </p>
  );
}
