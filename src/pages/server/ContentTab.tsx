// The "Mods" / "Plugins" / "Data packs" tab: what's installed, and a Modrinth
// browser filtered to what this server can run (its loader and version).
// Installing works while the server runs (it loads on the next start);
// turning add-ons off, updating or removing them needs it stopped, because a
// running server keeps their files open. Files from the computer can be
// added with a button or by dropping them on the window.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FilePlusIcon,
  Loader2Icon,
  PackageIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getCurrentWebview } from "@tauri-apps/api/webview";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import ErrorState from "@/components/ErrorState";
import {
  useAddAddonFiles,
  useAddonAction,
  useAddonSearch,
  useInstalledAddons,
  type AddonAction,
} from "@/api/queries";
import {
  isActive,
  type AddonHit,
  type AddonSort,
  type InstalledAddon,
  type Platform,
} from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { formatBytes, formatCount } from "@/lib/format";
import { modrinthUrl } from "@/lib/links";
import { cn } from "@/lib/utils";
import { contentTabName, useServerTab } from "./context";

/** How each platform's add-ons are called. */
const WORDS: Record<Platform, { one: string; many: string; type: "mod" | "plugin" | "datapack" }> =
  {
    fabric: { one: "mod", many: "mods", type: "mod" },
    paper: { one: "plugin", many: "plugins", type: "plugin" },
    vanilla: { one: "data pack", many: "data packs", type: "datapack" },
  };

function plural(n: number, w: { one: string; many: string }) {
  return `${n} ${n === 1 ? w.one : w.many}`;
}

const SORTS: { id: AddonSort; label: string }[] = [
  { id: "downloads", label: "Most popular" },
  { id: "relevance", label: "Best match" },
  { id: "updated", label: "Recently updated" },
  { id: "newest", label: "Newest" },
];

/** Add files from the computer (picked, or dropped when `paths` is given). */
function useAddFiles() {
  const { server, runtime } = useServerTab();
  const words = WORDS[server.platform];
  const add = useAddAddonFiles(server.id);
  const running = isActive(runtime.status);
  const run = (paths?: string[]) =>
    add.mutate(paths, {
      onSuccess: ({ added, problems }) => {
        if (added.length > 0) {
          toast.success(
            added.length === 1 ? `${added[0]} added` : `${plural(added.length, words)} added`,
            {
              description: running ? "Restart the server to load them." : undefined,
            },
          );
        }
        for (const problem of problems) toast.error(problem);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  return { run, isPending: add.isPending };
}

export default function ContentTab() {
  const { server } = useServerTab();
  const installed = useInstalledAddons(server.id);
  const [view, setView] = useState<"installed" | "browse">("installed");
  const [dragging, setDragging] = useState(false);
  const addFiles = useAddFiles();
  const count = installed.data?.items.length;
  const words = WORDS[server.platform];

  // Files dropped anywhere on the window while this tab is open.
  // The listener is added once; it calls whatever `run` is current.
  const addPaths = useRef(addFiles.run);
  useEffect(() => {
    addPaths.current = addFiles.run;
  });
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      setDragging(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop" && payload.paths.length > 0) {
        setView("installed");
        addPaths.current(payload.paths);
      }
    });
    return () => void unlisten.then((stop) => stop());
  }, []);

  return (
    <div className="flex flex-col gap-5">
      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-lg border-2 border-dashed border-white/40 bg-black/60">
          <span className="text-lg font-extrabold">Drop {words.many} to add them</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex flex-1 flex-wrap gap-1.5" role="tablist" aria-label="Show">
          {(
            [
              ["installed", "Installed", count],
              ["browse", "Browse Modrinth", undefined],
            ] as const
          ).map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id)}
              className={cn(
                "rounded px-3 py-1.5 text-[13px] font-bold transition-colors",
                view === id
                  ? "bg-tile text-white"
                  : "text-muted-foreground hover:bg-card hover:text-white",
              )}
            >
              {label}
              {n !== undefined && <span className="text-muted-foreground font-medium"> {n}</span>}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={addFiles.isPending}
          title={`Pick ${words.many} from your computer, or drop them on the window`}
          onClick={() => addFiles.run()}
        >
          {addFiles.isPending ? <Loader2Icon className="animate-spin" /> : <FilePlusIcon />}
          Add from file
        </Button>
      </div>

      {view === "installed" ? <InstalledView onBrowse={() => setView("browse")} /> : <BrowseView />}
    </div>
  );
}

// ---- Installed ---------------------------------------------------------------

function InstalledView({ onBrowse }: { onBrowse: () => void }) {
  const { server, runtime } = useServerTab();
  const words = WORDS[server.platform];
  const installed = useInstalledAddons(server.id);
  const action = useAddonAction(server.id);
  const [removing, setRemoving] = useState<InstalledAddon | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const active = isActive(runtime.status);
  // A .disabled data pack may still be loaded by Minecraft, so data packs
  // can only be removed, not turned off.
  const canToggle = server.platform !== "vanilla";

  const items = installed.data?.items ?? [];
  const updates = items.filter((i) => i.update);
  const busy = action.isPending || updatingAll;

  const run = (act: AddonAction, done: string) =>
    action.mutate(act, {
      onSuccess: () => toast.success(done),
      onError: (e) => toast.error(errorMessage(e)),
    });

  const updateAll = async () => {
    setUpdatingAll(true);
    const toastId = toast.loading(`Updating ${plural(updates.length, words)}…`);
    let failed = 0;
    for (const item of updates) {
      try {
        await action.mutateAsync({ kind: "update", file: item.file });
      } catch {
        failed += 1;
      }
    }
    setUpdatingAll(false);
    if (failed === 0) toast.success("Everything is up to date", { id: toastId });
    else toast.error(`${plural(failed, words)} couldn't be updated`, { id: toastId });
  };

  if (installed.error) {
    return <ErrorState error={installed.error} onRetry={() => installed.refetch()} />;
  }
  if (installed.isPending) return null;

  if (items.length === 0) {
    return (
      <div className="bg-card flex flex-col items-center gap-3 rounded-md px-6 py-10 text-center">
        <PackageIcon className="text-muted-foreground size-8" />
        <div className="flex flex-col gap-1">
          <b>No {words.many} yet</b>
          <span className="text-muted-foreground max-w-md text-[13px]">
            Find {words.many} for Minecraft {server.mcVersion} on Modrinth and Faber downloads them
            for you, with anything they need. Have the files already? Drop them here.
          </span>
        </div>
        <Button variant="green" onClick={onBrowse}>
          <SearchIcon /> Browse {words.many}
        </Button>
      </div>
    );
  }

  return (
    <>
      {updates.length > 0 && (
        <section className="bg-card flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md p-4.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b>
              {updates.length === 1 ? "1 update" : `${updates.length} updates`} for Minecraft{" "}
              {server.mcVersion}
            </b>
            <span className="text-muted-foreground text-[13px]">
              {active
                ? "Stop the server to update."
                : `Newer versions of your ${words.many}, from Modrinth.`}
            </span>
          </div>
          <Button variant="green" disabled={active || busy} onClick={() => void updateAll()}>
            {updatingAll && <Loader2Icon className="animate-spin" />}
            Update all
          </Button>
        </section>
      )}

      <ul className="bg-card flex flex-col rounded-md">
        {items.map((item) => {
          const pending =
            action.isPending && "file" in action.variables && action.variables.file === item.file;
          const title = item.project?.title ?? item.file;
          return (
            <li
              key={item.file}
              className="flex items-center gap-3 border-b border-[#3d3d3d] px-4 py-2.5 last:border-b-0"
            >
              <AddonIcon url={item.project?.iconUrl ?? null} dim={!item.enabled} />
              <div className={cn("flex min-w-0 flex-1 flex-col", !item.enabled && "opacity-60")}>
                <span className="truncate font-bold">{title}</span>
                <span className="text-muted-foreground truncate text-xs">
                  {[item.project?.version, item.project && item.file, formatBytes(item.sizeBytes)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {item.update && (
                <span
                  className="bg-blue-bg rounded px-2 py-0.5 text-[11px] font-extrabold tracking-[0.06em] text-[#bcd4ff] uppercase"
                  title={`Version ${item.update} is out`}
                >
                  Update
                </span>
              )}
              {!item.enabled && !canToggle && <span className="text-xs">Off</span>}
              {pending && <Loader2Icon className="text-muted-foreground size-4 animate-spin" />}
              {canToggle && (
                <Switch
                  aria-label={`${title} on`}
                  checked={item.enabled}
                  disabled={active || busy}
                  title={active ? `Stop the server to turn ${words.many} on or off` : undefined}
                  onCheckedChange={(on) =>
                    run(
                      { kind: on ? "enable" : "disable", file: item.file },
                      `${title} turned ${on ? "on" : "off"}`,
                    )
                  }
                />
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`More for ${title}`}>
                    <EllipsisIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {item.update && (
                    <DropdownMenuItem
                      disabled={active || busy}
                      onSelect={() =>
                        run(
                          { kind: "update", file: item.file },
                          `${title} updated to ${item.update}`,
                        )
                      }
                    >
                      <RefreshCwIcon /> Update to {item.update}
                    </DropdownMenuItem>
                  )}
                  {item.project && (
                    <DropdownMenuItem
                      onSelect={() => void openUrl(modrinthUrl(words.type, item.project!.slug))}
                    >
                      <ExternalLinkIcon /> View on Modrinth
                    </DropdownMenuItem>
                  )}
                  {(item.update || item.project) && <DropdownMenuSeparator />}
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={active || busy}
                    onSelect={() => setRemoving(item)}
                  >
                    <Trash2Icon /> Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>

      {installed.data?.offline && (
        <p className="text-muted-foreground text-xs">
          Couldn't reach Modrinth, so names and updates are missing.
        </p>
      )}
      {active && (
        <p className="text-muted-foreground text-xs">
          Stop the server to turn {words.many} on or off, update or remove them.
        </p>
      )}

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {removing?.project?.title ?? removing?.file}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Its file is deleted. Anything it added to the world may go away with it.
              {server.platform !== "vanilla" &&
                ` Other ${words.many} that need it may stop working.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (removing) {
                  run(
                    { kind: "remove", file: removing.file },
                    `${removing.project?.title ?? removing.file} removed`,
                  );
                }
                setRemoving(null);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function AddonIcon({ url, dim }: { url: string | null; dim?: boolean }) {
  const [broken, setBroken] = useState(false);
  return url && !broken ? (
    <img
      src={url}
      alt=""
      loading="lazy"
      onError={() => setBroken(true)}
      className={cn("bg-tile size-10 shrink-0 rounded-md object-cover", dim && "opacity-50")}
    />
  ) : (
    <span
      className={cn(
        "bg-tile text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-md",
        dim && "opacity-50",
      )}
    >
      <PackageIcon className="size-5" />
    </span>
  );
}

// ---- Browse ------------------------------------------------------------------

function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function BrowseView() {
  const { server, runtime } = useServerTab();
  const words = WORDS[server.platform];
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<AddonSort>("downloads");
  const search = useAddonSearch(server.id, useDebounced(query.trim(), 300), sort);
  const installed = useInstalledAddons(server.id);
  const action = useAddonAction(server.id);
  const running = isActive(runtime.status);

  const installedIds = useMemo(
    () => new Set(installed.data?.items.flatMap((i) => (i.project ? [i.project.id] : []))),
    [installed.data],
  );
  const hits = search.data?.pages.flatMap((p) => p.hits) ?? [];
  const installingId =
    action.isPending && action.variables.kind === "install" ? action.variables.projectId : null;

  const install = (hit: AddonHit) => {
    const toastId = toast.loading(`Installing ${hit.title}…`);
    action.mutate(
      { kind: "install", projectId: hit.id },
      {
        onSuccess: (added) => {
          const extra = added.length - 1;
          toast.success(
            `${hit.title} installed` +
              (extra > 0 ? `, with ${extra === 1 ? "1 thing" : `${extra} things`} it needs` : ""),
            {
              id: toastId,
              description: running ? "Restart the server to load it." : undefined,
            },
          );
        },
        onError: (e) => toast.error(errorMessage(e), { id: toastId }),
      },
    );
  };

  return (
    <>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            autoFocus
            placeholder={`Search ${words.many} for Minecraft ${server.mcVersion}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-10 pl-9"
          />
          {search.isFetching && !search.isFetchingNextPage && (
            <Loader2Icon className="text-muted-foreground absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin" />
          )}
        </div>
        <Select value={sort} onValueChange={(v) => setSort(v as AddonSort)}>
          <SelectTrigger aria-label="Order" className="w-44 data-[size=default]:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {search.error ? (
        <ErrorState error={search.error} onRetry={() => search.refetch()} />
      ) : search.isPending ? null : hits.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No {words.many} found for Minecraft {server.mcVersion}
          {query.trim() && <> matching “{query.trim()}”</>}.
        </p>
      ) : (
        <ul className="bg-card flex flex-col rounded-md">
          {hits.map((hit) => {
            const isInstalled = installedIds.has(hit.id);
            const installing = installingId === hit.id;
            return (
              <li
                key={hit.id}
                className="flex items-start gap-3 border-b border-[#3d3d3d] px-4 py-3 last:border-b-0"
              >
                <AddonIcon url={hit.iconUrl} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <button
                      type="button"
                      className="truncate text-left font-bold hover:underline"
                      title="View on Modrinth"
                      onClick={() => void openUrl(modrinthUrl(words.type, hit.slug))}
                    >
                      {hit.title}
                    </button>
                    <span className="text-muted-foreground text-xs">
                      by {hit.author} · {formatCount(hit.downloads)} downloads
                    </span>
                    {hit.madeFor && (
                      <span
                        className="bg-amber-bg text-amber-text rounded px-1.5 py-0.5 text-[11px] font-bold"
                        title={`Not marked for ${server.mcVersion} yet. Plugins usually keep working on newer versions of the same line.`}
                      >
                        Made for {hit.madeFor}
                      </span>
                    )}
                  </div>
                  <p className="text-muted-foreground line-clamp-2 text-[13px]">
                    {hit.description}
                  </p>
                </div>
                <Button
                  variant={isInstalled ? "outline" : "green"}
                  size="sm"
                  disabled={isInstalled || action.isPending}
                  onClick={() => install(hit)}
                  className="shrink-0"
                >
                  {installing ? (
                    <Loader2Icon className="animate-spin" />
                  ) : (
                    !isInstalled && <DownloadIcon />
                  )}
                  {isInstalled ? "Installed" : "Install"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {search.hasNextPage && (
        <Button
          variant="outline"
          className="self-center"
          disabled={search.isFetchingNextPage}
          onClick={() => void search.fetchNextPage()}
        >
          {search.isFetchingNextPage && <Loader2Icon className="animate-spin" />}
          Load more
        </Button>
      )}

      <p className="text-muted-foreground text-xs">
        {contentTabName(server.platform)} come from{" "}
        <button
          type="button"
          className="hover:text-foreground underline"
          onClick={() => void openUrl("https://modrinth.com")}
        >
          Modrinth
        </button>
        ,{" "}
        {
          {
            fabric: `showing only server mods made for Fabric ${server.mcVersion}.`,
            paper: `showing plugins made for ${server.mcVersion} or a little older; those usually still work.`,
            vanilla: `showing only data packs made for ${server.mcVersion}.`,
          }[server.platform]
        }{" "}
        Faber checks each download, and what you add from files too.
      </p>
    </>
  );
}
