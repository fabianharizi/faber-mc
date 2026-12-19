// Server name, icon and live status with the Start / Stop / Restart buttons.
// Shared by every tab. Design: docs/design/mockups/LaunchServerHeader.dc.html.
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import {
  EllipsisIcon,
  FolderOpenIcon,
  PencilIcon,
  PlayIcon,
  RotateCwIcon,
  SquareIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import StatusDot from "@/components/StatusDot";
import { useInstallProgress } from "@/api/events";
import { errorMessage } from "@/api/errors";
import {
  useAcceptEula,
  useDeleteServer,
  useForceStopServer,
  useInstallServer,
  useRenameServer,
  useRestartServer,
  useStartServer,
  useStopServer,
} from "@/api/queries";
import {
  api,
  isActive,
  isInstalled,
  platformName,
  type RuntimeInfo,
  type ServerConfig,
  type ServerStatus,
} from "@/api/servers";
import { serverIconUrl } from "@/lib/art";
import { formatDuration } from "@/lib/format";
import { useNow } from "@/lib/useNow";

const EULA_URL = "https://aka.ms/MinecraftEULA";

function formatMb(bytes: number) {
  return (bytes / 1024 / 1024).toFixed(1);
}

/** "Java 21: 40.0 / 190.0 MB" while installing. */
function InstallStatus({ id }: { id: string }) {
  const progress = useInstallProgress(id);
  if (!progress) return <>Installing · preparing the download…</>;
  const total = progress.total ? ` / ${formatMb(progress.total)}` : "";
  return (
    <>
      Installing · {progress.label}: {formatMb(progress.downloaded)}
      {total} MB
    </>
  );
}

/** A thin bar along the bottom of the banner while installing. */
export function InstallProgressBar({ id }: { id: string }) {
  const progress = useInstallProgress(id);
  const percent = progress?.total ? (progress.downloaded / progress.total) * 100 : null;
  return (
    <div className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
      <div
        className={percent === null ? "bg-green h-full w-1/4 animate-pulse" : "bg-green h-full"}
        style={percent === null ? undefined : { width: `${Math.min(100, percent)}%` }}
      />
    </div>
  );
}

function StatusLine({
  server,
  runtime,
  restarting,
}: {
  server: ServerConfig;
  runtime: RuntimeInfo;
  restarting: boolean;
}) {
  const now = useNow();
  const meta = `${platformName(server.platform)} ${server.mcVersion}`;
  const { status } = runtime;
  let text: React.ReactNode;
  let dot: ServerStatus = status;
  if (restarting && status !== "running") {
    text = "Restarting · saving the world…";
    dot = "stopping";
  } else if (status === "running") {
    const uptime = runtime.startedAt ? formatDuration(now - runtime.startedAt) : "";
    text = `Running for ${uptime} · ${meta}`;
  } else if (status === "starting") {
    text = "Starting · preparing the world…";
  } else if (status === "stopping") {
    text = "Stopping · saving the world…";
  } else if (status === "installing") {
    text = <InstallStatus id={server.id} />;
  } else if (status === "crashed") {
    text = `Crashed · ${runtime.lastError ?? "see the console for details"}`;
  } else {
    text = `Stopped · ${meta}`;
  }
  return (
    <span
      role="status"
      className="flex min-w-0 items-center gap-2 text-[#e6e6e6] [text-shadow:0_1px_6px_rgba(0,0,0,0.6)]"
    >
      <StatusDot status={dot} />
      <span className="truncate" title={typeof text === "string" ? text : undefined}>
        {text}
      </span>
    </span>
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
                void openUrl(EULA_URL);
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

function RenameDialog({
  server,
  open,
  onOpenChange,
}: {
  server: ServerConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState(server.name);
  const rename = useRenameServer();

  function submit(e: FormEvent) {
    e.preventDefault();
    rename.mutate(
      { id: server.id, name },
      {
        onSuccess: () => {
          onOpenChange(false);
          toast.success("Server renamed");
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) {
          setName(server.name);
          rename.reset();
        }
      }}
    >
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Rename server</DialogTitle>
          </DialogHeader>
          <Input autoFocus maxLength={48} value={name} onChange={(e) => setName(e.target.value)} />
          {rename.error && <p className="text-destructive text-sm">{errorMessage(rename.error)}</p>}
          <DialogFooter>
            <Button type="submit" variant="green" disabled={!name.trim() || rename.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  server,
  open,
  onOpenChange,
}: {
  server: ServerConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const deleteServer = useDeleteServer();
  function confirm() {
    deleteServer.mutate(server.id, {
      onSuccess: () => {
        toast.success(`Deleted “${server.name}”`);
        navigate("/servers", { replace: true });
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  }
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{server.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently deletes the server folder, including its world and all its files. This
            can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            Delete server
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function MoreMenu({ server, active }: { server: ServerConfig; active: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="translucent" size="xl" className="w-11 px-0" aria-label="More actions">
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setRenaming(true)}>
            <PencilIcon /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              api.openServerFolder(server.id).catch((e) => toast.error(errorMessage(e)))
            }
          >
            <FolderOpenIcon /> Open folder
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={active}
            onSelect={() => setDeleting(true)}
          >
            <Trash2Icon /> {active ? "Stop the server to delete it" : "Delete server"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameDialog server={server} open={renaming} onOpenChange={setRenaming} />
      <DeleteDialog server={server} open={deleting} onOpenChange={setDeleting} />
    </>
  );
}

function ForceStopButton({ id }: { id: string }) {
  const forceStop = useForceStopServer();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="translucent" size="xl" className="text-red-soft">
          <ZapIcon /> Force stop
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

export default function ServerHeader({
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
  const restart = useRestartServer();
  const [eulaOpen, setEulaOpen] = useState(false);
  // True between clicking Start and the backend reporting "starting".
  const [starting, setStarting] = useState(false);
  const { status } = runtime;
  const restarting = restart.isPending;

  async function begin(eulaJustAccepted = false) {
    setStarting(true);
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
      setStarting(false);
    }
  }

  function doStop() {
    stop.mutate(server.id, { onError: (e) => toast.error(errorMessage(e)) });
  }

  function doRestart() {
    restart.mutate(server.id, { onError: (e) => toast.error(errorMessage(e)) });
  }

  const stopped = status === "stopped" || status === "crashed";
  const busyLabel = restarting
    ? "Restarting…"
    : status === "installing"
      ? "Installing…"
      : status === "stopping"
        ? "Stopping…"
        : "Starting…";

  return (
    <div className="flex flex-wrap items-end gap-4">
      <img
        src={serverIconUrl(server.icon)}
        alt=""
        draggable={false}
        className="pixelated size-15 shrink-0 border-3 border-white"
      />
      <div className="flex min-w-65 flex-1 flex-col gap-1">
        <h1 className="truncate text-[30px] leading-tight font-extrabold [text-shadow:0_2px_12px_rgba(0,0,0,0.5)]">
          {server.name}
        </h1>
        <StatusLine server={server} runtime={runtime} restarting={restarting} />
      </div>
      <div className="flex gap-2">
        {status === "running" && !restarting ? (
          <>
            <Button variant="translucent" size="xl" onClick={doRestart}>
              <RotateCwIcon /> Restart
            </Button>
            <Button variant="red" size="xl" className="px-4.5" onClick={doStop}>
              <SquareIcon className="fill-current" /> Stop
            </Button>
          </>
        ) : stopped && !restarting ? (
          <Button
            variant="green"
            size="xl"
            className="px-5.5"
            disabled={starting}
            onClick={() => begin()}
          >
            <PlayIcon className="fill-current" /> Start
          </Button>
        ) : (
          <>
            <Button variant="translucent" size="xl" disabled>
              {busyLabel}
            </Button>
            {status === "stopping" && !restarting && <ForceStopButton id={server.id} />}
          </>
        )}
        <MoreMenu server={server} active={isActive(status) || restarting} />
      </div>
      <EulaDialog open={eulaOpen} onOpenChange={setEulaOpen} onAgree={() => begin(true)} />
    </div>
  );
}
