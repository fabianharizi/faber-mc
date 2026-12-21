// The "Backups" tab: back up now, and restore or delete earlier backups.
// A backup holds the world folders and the server's settings files.
import { useState } from "react";
import { ArchiveRestoreIcon, FolderOpenIcon, Loader2Icon, Trash2Icon } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import ErrorState from "@/components/ErrorState";
import { useBackupAction, useBackups } from "@/api/queries";
import { api, isActive, platformName, type Backup } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { formatBytes } from "@/lib/format";
import { useServerTab } from "./context";

const KIND: Record<Backup["kind"], string> = {
  manual: "Backup",
  "before-update": "Before a version change",
  "before-restore": "Before a restore",
};

function versionName(m: NonNullable<Backup["manifest"]>) {
  return `${platformName(m.platform)} ${m.mcVersion}`;
}

function addonCount(m: NonNullable<Backup["manifest"]>) {
  const n = m.addons.length;
  const what = m.platform === "fabric" ? "mod" : "plugin";
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}

function RestoreDetails({ backup, currentVersion }: { backup: Backup; currentVersion: string }) {
  const m = backup.manifest;
  return (
    <>
      <p>
        The world and settings go back to how they were on {when(backup.createdAt)}
        {m && (m.platform === "vanilla" ? "" : `, with the ${addonCount(m)} it had then`)}.
      </p>
      {m && m.mcVersion !== currentVersion && (
        <p>
          The server also goes back to <strong>{versionName(m)}</strong>, and installs it on the
          next start.
        </p>
      )}
      <p>Faber backs up the current state first, so you can undo this.</p>
    </>
  );
}

function when(ms: number) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function BackupsTab() {
  const { server, runtime } = useServerTab();
  const backups = useBackups(server.id);
  const action = useBackupAction(server.id);
  const [confirm, setConfirm] = useState<{ kind: "restore" | "delete"; backup: Backup } | null>(
    null,
  );
  const active = isActive(runtime.status);
  const creating = action.isPending && action.variables.kind === "create";

  const create = () => {
    const toastId = toast.loading(active ? "Saving the world, then backing up…" : "Backing up…");
    action.mutate(
      { kind: "create" },
      {
        onSuccess: () => toast.success("Backup made", { id: toastId }),
        onError: (e) => toast.error(errorMessage(e), { id: toastId }),
      },
    );
  };

  const run = () => {
    if (!confirm) return;
    const { kind, backup } = confirm;
    const toastId = kind === "restore" ? toast.loading("Restoring…") : undefined;
    action.mutate(
      { kind, file: backup.file },
      {
        onSuccess: () =>
          toast.success(
            kind === "restore"
              ? `Restored the backup from ${when(backup.createdAt)}`
              : "Backup deleted",
            { id: toastId },
          ),
        onError: (e) => toast.error(errorMessage(e), { id: toastId }),
      },
    );
    setConfirm(null);
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="bg-card flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md p-4.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b>Back up {server.name}</b>
          <span className="text-muted-foreground text-[13px]">
            Saves the world, the server's settings, whitelist and operators, its mods or plugins,
            and which Minecraft version it runs. Works while the server runs.
          </span>
        </div>
        <Button
          variant="outline"
          onClick={() =>
            api.openBackupsFolder(server.id).catch((e) => toast.error(errorMessage(e)))
          }
        >
          <FolderOpenIcon /> Open folder
        </Button>
        <Button variant="green" disabled={action.isPending} onClick={create}>
          {creating && <Loader2Icon className="animate-spin" />}
          Back up now
        </Button>
      </section>

      {backups.error ? (
        <ErrorState error={backups.error} onRetry={() => backups.refetch()} />
      ) : backups.data?.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No backups yet. Faber also makes one by itself before you change the Minecraft version.
        </p>
      ) : (
        <ul className="bg-card flex flex-col rounded-md">
          {backups.data?.map((b) => (
            <li
              key={b.file}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#3d3d3d] px-4 py-3 last:border-b-0"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-bold">{when(b.createdAt)}</span>
                <span className="text-muted-foreground text-xs">
                  {[
                    b.manifest && versionName(b.manifest),
                    KIND[b.kind] ?? b.kind,
                    formatBytes(b.sizeBytes),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {b.manifest && b.manifest.addons.length > 0 && (
                  <details className="text-muted-foreground text-xs">
                    <summary className="hover:text-foreground w-fit cursor-pointer">
                      {addonCount(b.manifest)}
                    </summary>
                    <ul className="mt-1 flex flex-col gap-0.5 pl-3 font-mono">
                      {b.manifest.addons.map((a) => (
                        <li key={a} className="truncate">
                          {a}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={active || action.isPending}
                title={active ? "Stop the server to restore a backup" : undefined}
                onClick={() => setConfirm({ kind: "restore", backup: b })}
              >
                <ArchiveRestoreIcon /> Restore
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete the backup from ${when(b.createdAt)}`}
                disabled={action.isPending}
                onClick={() => setConfirm({ kind: "delete", backup: b })}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {active && (backups.data?.length ?? 0) > 0 && (
        <p className="text-muted-foreground text-xs">Stop the server to restore a backup.</p>
      )}

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "restore" ? "Restore this backup?" : "Delete this backup?"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {confirm?.kind === "restore" ? (
                  <RestoreDetails backup={confirm.backup} currentVersion={server.mcVersion} />
                ) : (
                  <p>This can't be undone.</p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={confirm?.kind === "delete" ? "destructive" : "default"}
              onClick={run}
            >
              {confirm?.kind === "restore" ? "Restore" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
