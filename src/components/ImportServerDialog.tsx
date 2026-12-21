// Bring in a server the user already runs: pick its folder (or a .zip, as
// hosting companies export them), check what Faber found, and import. The
// files are copied; Faber installs its own server jar on the first start.
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { FileArchiveIcon, FolderOpenIcon, Loader2Icon } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useImportServer, useSettings, useVersions } from "@/api/queries";
import { api, PLATFORMS, type ImportInspection, type Platform } from "@/api/servers";
import { errorMessage } from "@/api/errors";
import { formatBytes } from "@/lib/format";

export default function ImportServerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [found, setFound] = useState<ImportInspection | null>(null);
  const [picking, setPicking] = useState<"folder" | "zip" | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  const close = (imported: boolean) => {
    // Closing mid-copy would remove an unpacked .zip that's being moved.
    if (copying && !imported) return;
    // An unpacked .zip that wasn't imported is cleaned up.
    if (found && !imported) void api.discardImport(found.source);
    setFound(null);
    setPickError(null);
    onOpenChange(false);
  };

  const pick = (zip: boolean) => {
    setPicking(zip ? "zip" : "folder");
    setPickError(null);
    api
      .pickServerToImport(zip)
      .then((result) => result && setFound(result))
      .catch((e) => setPickError(errorMessage(e)))
      .finally(() => setPicking(null));
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import a server</DialogTitle>
          <DialogDescription>
            Bring a server you already have: its worlds, settings, players and mods or plugins come
            along. Faber copies it, so the original stays as it is.
          </DialogDescription>
        </DialogHeader>
        {found ? (
          <ImportForm
            found={found}
            onBusy={setCopying}
            onBack={() => close(false)}
            onDone={() => close(true)}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                variant="outline"
                className="h-auto flex-col gap-1 py-4"
                disabled={picking !== null}
                onClick={() => pick(false)}
              >
                {picking === "folder" ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <FolderOpenIcon />
                )}
                Choose its folder
              </Button>
              <Button
                variant="outline"
                className="h-auto flex-col gap-1 py-4"
                disabled={picking !== null}
                onClick={() => pick(true)}
              >
                {picking === "zip" ? <Loader2Icon className="animate-spin" /> : <FileArchiveIcon />}
                {picking === "zip" ? "Unpacking…" : "Choose a .zip"}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              The folder with server.properties in it. From a hosting company? Download your
              server's files as a .zip from their panel.
            </p>
            {pickError && <p className="text-destructive text-sm">{pickError}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImportForm({
  found,
  onBusy,
  onBack,
  onDone,
}: {
  found: ImportInspection;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const settings = useSettings();
  const importServer = useImportServer();
  const [name, setName] = useState(found.name);
  const [platform, setPlatform] = useState<Platform>(found.platform ?? "vanilla");
  const [version, setVersion] = useState<string | null>(null);
  const versions = useVersions(platform);

  // The version found in the folder, even if the list doesn't have it.
  const options = versions.data?.map((v) => v.id) ?? [];
  if (found.mcVersion && !options.includes(found.mcVersion)) options.unshift(found.mcVersion);
  const picked =
    (version && options.includes(version) ? version : null) ??
    (found.mcVersion && options.includes(found.mcVersion) ? found.mcVersion : null) ??
    options[0] ??
    "";

  const what = platform === "paper" ? "plugin" : "mod";
  const summary = [
    found.worlds.length === 0
      ? "no world yet"
      : found.worlds.length === 1
        ? `world “${found.worlds[0]}”`
        : `${found.worlds.length} worlds`,
    found.addons > 0 && `${found.addons} ${what}${found.addons === 1 ? "" : "s"}`,
    formatBytes(found.sizeBytes),
  ]
    .filter(Boolean)
    .join(" · ");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !picked || found.problem) return;
    onBusy(true);
    importServer.mutate(
      {
        source: found.source,
        server: {
          name: name.trim(),
          platform,
          mcVersion: picked,
          memoryMb: settings.data?.defaultMemoryMb ?? 4096,
        },
      },
      {
        onSettled: () => onBusy(false),
        onSuccess: (server) => {
          toast.success(`Imported “${server.name}”`, {
            description: "Faber installs the server software when you start it.",
          });
          onDone();
          navigate(`/servers/${server.id}`);
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="bg-card flex flex-col gap-0.5 rounded-md px-3 py-2.5">
        <span className="truncate text-xs font-bold" title={found.source}>
          {found.source}
        </span>
        <span className="text-muted-foreground text-xs">{summary}</span>
      </div>

      {found.problem ? (
        <p className="text-destructive text-sm">{found.problem}.</p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="import-name">Name</Label>
            <Input
              id="import-name"
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-type">Type</Label>
              <Select value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
                <SelectTrigger id="import-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLATFORMS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-version">Minecraft version</Label>
              <Select value={picked} onValueChange={setVersion} disabled={options.length === 0}>
                <SelectTrigger id="import-version" className="w-full">
                  <SelectValue placeholder={versions.isPending ? "Loading…" : "Pick one"} />
                </SelectTrigger>
                <SelectContent>
                  {options.map((v) => (
                    <SelectItem key={v} value={v}>
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            {found.platform && found.mcVersion
              ? "Faber read the type and version from the server's files. Change them if they're wrong."
              : "Faber couldn't tell everything from the files: check the type and version."}{" "}
            Pick the version the server ran; a newer one updates its world for good.
          </p>
        </>
      )}

      {importServer.error && (
        <p className="text-destructive text-sm">{errorMessage(importServer.error)}</p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="green"
          disabled={!!found.problem || !name.trim() || !picked || importServer.isPending}
        >
          {importServer.isPending && <Loader2Icon className="animate-spin" />}
          {importServer.isPending ? "Copying…" : "Import"}
        </Button>
      </DialogFooter>
    </form>
  );
}
