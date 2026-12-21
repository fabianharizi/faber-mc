// The green arrow at the bottom of the rail when a newer Faber is out (shown
// when automatic updates are off, or one came out while Faber was open).
// Installing stops every server first and restarts the app.
import { useState } from "react";
import { ArrowDownToLineIcon } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRuntimes, useUpdate } from "@/api/queries";
import { api, isActive } from "@/api/servers";
import { errorMessage } from "@/api/errors";

export default function UpdateButton() {
  const update = useUpdate();
  const runtimes = useRuntimes();
  const [open, setOpen] = useState(false);
  const running = Object.values(runtimes.data ?? {}).filter((r) => isActive(r.status)).length;

  if (!update.data) return <div className="size-13" aria-hidden />;
  const { version, notes } = update.data;

  const install = () => {
    setOpen(false);
    toast.loading(running > 0 ? "Stopping servers, then updating…" : `Updating to ${version}…`, {
      description: "Faber restarts when it's done.",
      duration: Infinity,
    });
    // On success Faber restarts, so only a failure comes back.
    api.installUpdate().catch((e) => {
      toast.dismiss();
      toast.error(errorMessage(e));
    });
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Update to Faber ${version}`}
            onClick={() => setOpen(true)}
            className="bg-green/20 text-green-text hover:bg-green/30 focus-visible:ring-ring grid size-13 place-items-center rounded-[6px] transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <ArrowDownToLineIcon className="size-5.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">Update to {version}</TooltipContent>
      </Tooltip>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Update to Faber {version}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {running > 0 && (
                  <p>
                    {running === 1 ? "The running server stops" : `${running} running servers stop`}{" "}
                    first (saving their worlds), and players are disconnected.
                  </p>
                )}
                <p>Faber restarts when the update is installed.</p>
                {notes && (
                  <pre className="bg-rail max-h-48 overflow-y-auto rounded-md p-3 font-sans text-xs whitespace-pre-wrap">
                    {notes}
                  </pre>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Later</AlertDialogCancel>
            <AlertDialogAction onClick={install}>Update now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
