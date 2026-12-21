// Pick (or change) how friends connect to a server. The options scroll on
// small windows; Cancel and Save stay at the bottom.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePlayit, useSetSharing } from "@/api/queries";
import type { ServerConfig, Sharing } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import SharingOptions from "./SharingOptions";

export default function ChangeSharingDialog({
  server,
  open,
  onOpenChange,
  onNeedsPlayit,
}: {
  server: ServerConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Picked playit.gg but no account is linked yet. */
  onNeedsPlayit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-xl">
        <ChangeSharingForm
          server={server}
          onClose={() => onOpenChange(false)}
          onNeedsPlayit={onNeedsPlayit}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Inside the dialog's content, so it starts fresh every time it opens. */
function ChangeSharingForm({
  server,
  onClose,
  onNeedsPlayit,
}: {
  server: ServerConfig;
  onClose: () => void;
  onNeedsPlayit: () => void;
}) {
  const [choice, setChoice] = useState<Sharing | null>(server.sharing);
  const setSharing = useSetSharing();
  const { data: playit } = usePlayit();

  const save = () => {
    if (!choice) return;
    setSharing.mutate(
      { id: server.id, sharing: choice },
      {
        onSuccess: () => {
          onClose();
          if (choice === "playit" && playit && !playit.connected) onNeedsPlayit();
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>How should friends connect?</DialogTitle>
        <DialogDescription>You can change this any time.</DialogDescription>
      </DialogHeader>
      {/* Only the options scroll; the buttons stay in view. */}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 py-0.5">
        <SharingOptions value={choice} onChange={setChoice} />
      </div>
      {setSharing.error && (
        <p className="text-destructive text-sm">{errorMessage(setSharing.error)}</p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="green"
          disabled={!choice || choice === server.sharing || setSharing.isPending}
          onClick={save}
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
