// The "Worlds" tab: the worlds in the server's folder, which one it plays,
// and making, importing (singleplayer or .zip), downloading and deleting them.
// Switching and deleting need the server stopped; importing and downloading
// work while it runs (downloading pauses saving for a moment, like a backup).
import { useState, type FormEvent } from "react";
import {
  ChevronDownIcon,
  DownloadIcon,
  EllipsisIcon,
  FileArchiveIcon,
  GlobeIcon,
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
  UserIcon,
} from "lucide-react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import ErrorState from "@/components/ErrorState";
import { useSingleplayerWorlds, useWorldAction, useWorlds, type WorldAction } from "@/api/queries";
import { isActive, type World, type WorldType } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { formatBytes, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useServerTab } from "./context";

const WORLD_TYPES: { id: WorldType; label: string }[] = [
  { id: "default", label: "Normal" },
  { id: "flat", label: "Superflat" },
  { id: "largeBiomes", label: "Large biomes" },
  { id: "amplified", label: "Amplified" },
];

export default function WorldsTab() {
  const { server, runtime } = useServerTab();
  const worlds = useWorlds(server.id);
  const action = useWorldAction(server.id);
  const [dialog, setDialog] = useState<"new" | "singleplayer" | null>(null);
  const [deleting, setDeleting] = useState<World | null>(null);
  const active = isActive(runtime.status);

  /** After an import: offer to play it right away. */
  const imported = (name: string | null, toastId?: string | number) => {
    if (name === null) {
      toast.dismiss(toastId);
      return;
    }
    toast.success(`${name} added`, {
      id: toastId,
      action: active
        ? undefined
        : {
            label: "Play it",
            onClick: () =>
              action.mutate(
                { kind: "activate", name },
                {
                  onSuccess: () => toast.success(`The server now plays ${name}`),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              ),
          },
      description: active ? "Stop the server to switch to it." : undefined,
    });
  };

  const run = (act: WorldAction) => {
    const toastId =
      act.kind === "export"
        ? toast.loading(active ? "Saving the world, then zipping…" : "Zipping the world…")
        : undefined;
    action.mutate(act, {
      onSuccess: (result) => {
        switch (act.kind) {
          case "activate":
            toast.success(`The server now plays ${act.name}`, {
              description: "It loads the next time the server starts.",
            });
            break;
          case "delete":
            toast.success(`${act.name} deleted`);
            break;
          case "export":
            toast.success(`${act.name} saved to your Downloads folder`, {
              id: toastId,
              description: result ?? undefined,
            });
            break;
          case "create":
            toast.success(`${act.name} is ready`, {
              description: "Minecraft makes it the next time the server starts.",
            });
            break;
          default:
            imported(result, toastId);
        }
      },
      onError: (e) => toast.error(errorMessage(e), { id: toastId }),
    });
  };

  if (worlds.error) return <ErrorState error={worlds.error} onRetry={() => worlds.refetch()} />;

  return (
    <div className="flex flex-col gap-5">
      <section className="bg-card flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md p-4.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b>Worlds</b>
          <span className="text-muted-foreground text-[13px]">
            The server plays one world at a time. Bring in your own worlds, start fresh ones, or
            download them to keep.
          </span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" disabled={action.isPending}>
              Import <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("singleplayer")}>
              <UserIcon /> From your singleplayer worlds
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                const toastId = toast.loading("Choose a .zip file…");
                action.mutate(
                  { kind: "import-zip" },
                  {
                    onSuccess: (name) => imported(name, toastId),
                    onError: (e) => toast.error(errorMessage(e), { id: toastId }),
                  },
                );
              }}
            >
              <FileArchiveIcon /> From a .zip file
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="green"
          disabled={active || action.isPending}
          title={active ? "Stop the server to make a new world" : undefined}
          onClick={() => setDialog("new")}
        >
          <PlusIcon /> New world
        </Button>
      </section>

      {worlds.isPending ? null : (
        <ul className="bg-card flex flex-col rounded-md">
          {worlds.data.map((w) => {
            const pending =
              action.isPending && "name" in action.variables && action.variables.name === w.name;
            return (
              <li
                key={w.name}
                className="flex items-center gap-3 border-b border-[#3d3d3d] px-4 py-3 last:border-b-0"
              >
                <span
                  className={cn(
                    "bg-tile flex size-10 shrink-0 items-center justify-center rounded-md",
                    w.active ? "text-green-text" : "text-muted-foreground",
                  )}
                >
                  <GlobeIcon className="size-5" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-bold">{w.name}</span>
                  <span className="text-muted-foreground truncate text-xs">
                    {w.exists
                      ? [
                          formatBytes(w.sizeBytes),
                          w.modifiedAt && `last saved ${formatDate(w.modifiedAt)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "New: Minecraft makes it the next time the server starts"}
                  </span>
                </div>
                {pending && <Loader2Icon className="text-muted-foreground size-4 animate-spin" />}
                {w.active ? (
                  <span className="bg-green/30 text-green-text rounded px-2 py-0.5 text-[11px] font-extrabold tracking-[0.06em] uppercase">
                    {active ? "Playing" : "Plays next"}
                  </span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={active || action.isPending}
                    title={active ? "Stop the server to switch worlds" : undefined}
                    onClick={() => run({ kind: "activate", name: w.name })}
                  >
                    Play this world
                  </Button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`More for ${w.name}`}
                      disabled={!w.exists}
                    >
                      <EllipsisIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={action.isPending}
                      onSelect={() => run({ kind: "export", name: w.name })}
                    >
                      <DownloadIcon /> Download as .zip
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={w.active || active || action.isPending}
                      onSelect={() => setDeleting(w)}
                    >
                      <Trash2Icon /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-muted-foreground text-xs">
        {active
          ? "Stop the server to switch worlds, make a new one or delete one."
          : "To delete the world the server plays, switch to another one first."}{" "}
        Back up from the Backups tab before big changes.
      </p>

      <NewWorldDialog
        open={dialog === "new"}
        onOpenChange={(open) => !open && setDialog(null)}
        taken={worlds.data?.map((w) => w.name.toLowerCase()) ?? []}
        onCreate={(world) => {
          run({ kind: "create", ...world });
          setDialog(null);
        }}
      />
      <SingleplayerDialog
        open={dialog === "singleplayer"}
        onOpenChange={(open) => !open && setDialog(null)}
        mcVersion={server.mcVersion}
        onImport={(folder) => {
          const toastId = toast.loading(`Copying ${folder}…`);
          action.mutate(
            { kind: "import-singleplayer", folder },
            {
              onSuccess: (name) => imported(name, toastId),
              onError: (e) => toast.error(errorMessage(e), { id: toastId }),
            },
          );
          setDialog(null);
        }}
      />

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Everything built in it is gone for good, unless a backup has it. Download it first to
              keep a copy.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) run({ kind: "delete", name: deleting.name });
                setDeleting(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function NewWorldDialog({
  open,
  onOpenChange,
  taken,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  taken: string[];
  onCreate: (world: { name: string; seed: string; levelType: WorldType }) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New world</DialogTitle>
          <DialogDescription>
            The server switches to it. Your other worlds stay, so you can switch back.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form starts empty each time. */}
        {open && <NewWorldForm taken={taken} onCreate={onCreate} />}
      </DialogContent>
    </Dialog>
  );
}

function NewWorldForm({
  taken,
  onCreate,
}: {
  taken: string[];
  onCreate: (world: { name: string; seed: string; levelType: WorldType }) => void;
}) {
  const [name, setName] = useState("");
  const [seed, setSeed] = useState("");
  const [levelType, setLevelType] = useState<WorldType>("default");
  const clean = name.trim();
  const problem = /[<>:"/\\|?*]/.test(clean)
    ? "Names can't have < > : \" / \\ | ? or *"
    : taken.includes(clean.toLowerCase())
      ? "There's already a world with this name"
      : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (clean && !problem) onCreate({ name: clean, seed, levelType });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="world-name">Name</Label>
        <Input
          id="world-name"
          autoFocus
          maxLength={64}
          placeholder="survival"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {problem && <p className="text-destructive text-xs">{problem}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="world-type">Type</Label>
        <Select value={levelType} onValueChange={(v) => setLevelType(v as WorldType)}>
          <SelectTrigger id="world-type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WORLD_TYPES.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="world-seed">Seed</Label>
        <Input
          id="world-seed"
          placeholder="Random"
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
        />
        <p className="text-muted-foreground text-xs">
          The same seed makes the same landscape. Leave it empty for a surprise.
        </p>
      </div>
      <DialogFooter>
        <Button type="submit" variant="green" disabled={!clean || problem !== null}>
          Make world
        </Button>
      </DialogFooter>
    </form>
  );
}

function SingleplayerDialog({
  open,
  onOpenChange,
  mcVersion,
  onImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mcVersion: string;
  onImport: (folder: string) => void;
}) {
  const saves = useSingleplayerWorlds(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Your singleplayer worlds</DialogTitle>
          <DialogDescription>
            From the Minecraft launcher on this computer. Faber copies the world; the original stays
            as it is. A world from a newer Minecraft than {mcVersion} won't open on this server.
          </DialogDescription>
        </DialogHeader>
        {saves.isPending ? (
          <Loader2Icon className="text-muted-foreground mx-auto size-5 animate-spin" />
        ) : saves.error ? (
          <p className="text-destructive text-sm">{errorMessage(saves.error)}</p>
        ) : saves.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No singleplayer worlds found on this computer.
          </p>
        ) : (
          <ul className="-mx-2 flex max-h-96 flex-col overflow-y-auto">
            {saves.data.map((s) => (
              <li
                key={s.folder}
                className="hover:bg-card-hover flex items-center gap-3 rounded-md px-2 py-2"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-bold">{s.folder}</span>
                  <span className="text-muted-foreground text-xs">
                    {[
                      formatBytes(s.sizeBytes),
                      s.modifiedAt && `played ${formatDate(s.modifiedAt)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <Button variant="outline" size="sm" onClick={() => onImport(s.folder)}>
                  Add to server
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
