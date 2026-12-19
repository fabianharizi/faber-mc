import { useState } from "react";
import { LoaderCircleIcon } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useCloseRequested } from "@/api/events";
import { errorMessage } from "@/api/errors";
import { api } from "@/api/servers";

/**
 * Shown when the window is closed while servers run (the backend holds the
 * close and sends `close-requested`). Quitting stops every server cleanly first.
 */
export default function QuitDialog() {
  const [open, setOpen] = useState(false);
  const [quitting, setQuitting] = useState(false);
  useCloseRequested(() => setOpen(true));

  function quit() {
    setQuitting(true);
    api.quitApp().catch((e) => {
      setQuitting(false);
      toast.error(errorMessage(e));
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !quitting && setOpen(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Servers are still running</AlertDialogTitle>
          <AlertDialogDescription>
            {quitting
              ? "Saving the worlds and stopping the servers. This can take a few seconds…"
              : "Quitting stops them first, so their worlds are saved. Players on them will be disconnected."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={quitting}>Keep running</AlertDialogCancel>
          <Button onClick={quit} disabled={quitting}>
            {quitting && <LoaderCircleIcon className="animate-spin" />}
            Stop servers and quit
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
