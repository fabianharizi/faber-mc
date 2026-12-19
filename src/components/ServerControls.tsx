import { useState } from "react";
import { LoaderCircleIcon, PlayIcon, SquareIcon, ZapIcon } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useInstallProgress } from "@/api/events";
import { errorMessage } from "@/api/errors";
import {
  useAcceptEula,
  useForceStopServer,
  useInstallServer,
  useStartServer,
  useStopServer,
} from "@/api/queries";
import { isInstalled, type RuntimeInfo, type ServerConfig } from "@/api/servers";

const EULA_URL = "https://aka.ms/MinecraftEULA";

function formatMb(bytes: number) {
  return (bytes / 1024 / 1024).toFixed(1);
}

function InstallProgressBar({ id }: { id: string }) {
  const progress = useInstallProgress(id);
  const percent = progress?.total
    ? Math.min(100, (progress.downloaded / progress.total) * 100)
    : null;
  return (
    <div className="space-y-1.5">
      <div className="bg-muted h-2 overflow-hidden rounded-full">
        <div
          className={
            percent === null
              ? "bg-primary/60 h-full w-1/3 animate-pulse"
              : "bg-primary h-full transition-[width]"
          }
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        {progress
          ? `${progress.label}: ${formatMb(progress.downloaded)}${progress.total ? ` / ${formatMb(progress.total)}` : ""} MB`
          : "Preparing download…"}
      </p>
    </div>
  );
}

function EulaDialog({
  open,
  onOpenChange,
  onAgree,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAgree: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Minecraft EULA</AlertDialogTitle>
          <AlertDialogDescription>
            To run a Minecraft server you need to agree to the{" "}
            <a
              href={EULA_URL}
              className="text-foreground underline underline-offset-4"
              onClick={(e) => {
                e.preventDefault();
                openUrl(EULA_URL);
              }}
            >
              Minecraft End User License Agreement
            </a>
            . You only need to do this once per server.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onAgree}>I agree, start the server</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ForceStopButton({ id }: { id: string }) {
  const forceStop = useForceStopServer();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="text-destructive hover:text-destructive">
          <ZapIcon />
          Force stop
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Force stop the server?</AlertDialogTitle>
          <AlertDialogDescription>
            The server is still saving. Force stopping ends it right away, and changes to the world
            since the last save can be lost. Only do this if it seems stuck.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep waiting</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => forceStop.mutate(id, { onError: (e) => toast.error(errorMessage(e)) })}
          >
            Force stop
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Start / stop buttons, install progress and the last error for one server. */
export default function ServerControls({
  server,
  runtime,
}: {
  server: ServerConfig;
  runtime: RuntimeInfo;
}) {
  const install = useInstallServer();
  const acceptEula = useAcceptEula();
  const start = useStartServer();
  const stop = useStopServer();
  const [eulaOpen, setEulaOpen] = useState(false);
  // True while a start is in progress on our side (between the button click
  // and the backend reporting "starting").
  const [busy, setBusy] = useState(false);
  const { status } = runtime;

  async function begin(eulaJustAccepted = false) {
    setBusy(true);
    try {
      let current = server;
      if (eulaJustAccepted) current = await acceptEula.mutateAsync(current.id);
      if (!isInstalled(current)) current = await install.mutateAsync(current.id);
      if (!current.eulaAccepted) {
        setEulaOpen(true);
        return;
      }
      await start.mutateAsync(current.id);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const stopped = status === "stopped" || status === "crashed";
  // Shown under the buttons. Start errors (like a busy port) are toasts instead.
  const lastError = stopped ? runtime.lastError : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {stopped && (
          <Button onClick={() => begin()} disabled={busy}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <PlayIcon />}
            {isInstalled(server) ? "Start" : "Install and start"}
          </Button>
        )}
        {status === "installing" && (
          <Button disabled>
            <LoaderCircleIcon className="animate-spin" />
            Installing…
          </Button>
        )}
        {(status === "starting" || status === "running") && (
          <Button
            variant="outline"
            onClick={() => stop.mutate(server.id, { onError: (e) => toast.error(errorMessage(e)) })}
          >
            <SquareIcon />
            Stop
          </Button>
        )}
        {status === "stopping" && (
          <>
            <Button variant="outline" disabled>
              <LoaderCircleIcon className="animate-spin" />
              Stopping…
            </Button>
            <ForceStopButton id={server.id} />
          </>
        )}
      </div>

      {status === "installing" && <InstallProgressBar id={server.id} />}

      {lastError && (
        <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-sm break-words">
          {lastError}
        </p>
      )}

      <EulaDialog open={eulaOpen} onOpenChange={setEulaOpen} onAgree={() => begin(true)} />
    </div>
  );
}
