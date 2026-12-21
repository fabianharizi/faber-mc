// The bottom of the Properties tab: memory, JVM arguments, crash restarts and
// the Minecraft version.
import { useState } from "react";
import { FolderOpenIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { KeyLabel, Row, Section } from "@/components/SettingsSection";
import { errorMessage } from "@/api/errors";
import {
  useAppInfo,
  useChangeVersion,
  useSetAutoRestart,
  useSetStartWithApp,
  useSettings,
  useUpdateLaunchSettings,
  useVersions,
} from "@/api/queries";
import {
  api,
  isActive,
  isInstalled,
  platformName,
  type ServerConfig,
  type ServerStatus,
} from "@/api/servers";
import { formatMemory } from "@/lib/format";
import { START_AT_LOGIN_LABEL } from "@/lib/platform";

const MIN_MEMORY_MB = 512;
const STEP_MB = 512;
/** Slider limit when the computer's memory is unknown. */
const FALLBACK_MAX_MB = 16 * 1024;

function LaunchSettings({ server, active }: { server: ServerConfig; active: boolean }) {
  const info = useAppInfo();
  const update = useUpdateLaunchSettings();
  const [memoryMb, setMemoryMb] = useState(server.memoryMb);
  const [custom, setCustom] = useState(server.jvmArgs !== null);
  const recommended = isInstalled(server) ? (server.install?.recommendedJvmArgs ?? []) : [];
  const [args, setArgs] = useState(server.jvmArgs ?? recommended.join(" "));

  const total = info.data?.totalMemoryMb ?? null;
  const maxMb = Math.max(
    server.memoryMb,
    total ? Math.floor(total / STEP_MB) * STEP_MB : FALLBACK_MAX_MB,
  );
  const tooMuch = total !== null && memoryMb > total * 0.75;
  const jvmArgs = custom && args.trim() ? args.trim() : null;
  const dirty = memoryMb !== server.memoryMb || jvmArgs !== server.jvmArgs;

  function save() {
    update.mutate(
      { id: server.id, memoryMb, jvmArgs },
      {
        onSuccess: () =>
          toast.success(active ? "Saved. Restart the server to apply." : "Settings saved"),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  }

  return (
    <Section title="Memory and Java">
      <Row>
        <div className="flex items-baseline justify-between gap-3">
          <KeyLabel id="memory-label">Memory</KeyLabel>
          <b className="text-[22px] font-extrabold">{formatMemory(memoryMb)}</b>
        </div>
        <Slider
          aria-labelledby="memory-label"
          min={MIN_MEMORY_MB}
          max={maxMb}
          step={STEP_MB}
          value={[memoryMb]}
          onValueChange={([value]) => setMemoryMb(value)}
        />
        <p className="text-muted-foreground text-[13px] leading-snug">
          {total !== null && `This PC has ${formatMemory(Math.round(total / 1024) * 1024)}. `}
          2–4 GB is plenty for a few friends; modded servers often want 6 GB or more.
        </p>
        {tooMuch && (
          <p className="bg-amber-bg border-amber text-amber-text flex gap-2.5 rounded border-l-4 px-3.5 py-3 text-[13px] leading-snug">
            <TriangleAlertIcon className="text-amber mt-0.5 size-4 shrink-0" />
            That's most of this computer's memory. Leave some for the computer itself and for
            Minecraft if you play on it.
          </p>
        )}
      </Row>
      <Row
        title="Custom JVM arguments"
        description="For advanced users. Memory is set with the slider above."
        control={
          <Switch
            size="lg"
            aria-label="Custom JVM arguments"
            checked={custom}
            onCheckedChange={(checked) => {
              setCustom(checked);
              if (checked && !args.trim()) setArgs(recommended.join(" "));
            }}
          />
        }
      >
        {custom ? (
          <Textarea
            aria-label="JVM arguments"
            className="bg-rail dark:bg-rail border-border-strong min-h-24 rounded font-mono text-xs"
            placeholder="-XX:+UseG1GC …"
            value={args}
            onChange={(e) => setArgs(e.target.value)}
          />
        ) : (
          <p className="text-faint text-xs">
            {server.platform === "paper"
              ? recommended.length > 0
                ? `Using Paper's recommended flags (${recommended.length} flags).`
                : "Paper's recommended flags are used once the server is installed."
              : "Using Java's defaults."}
          </p>
        )}
      </Row>
      <Row className="flex-row items-center justify-between">
        <span className="text-faint text-xs">Applies the next time the server starts.</span>
        <Button variant="outline" onClick={save} disabled={!dirty || update.isPending}>
          {update.isPending && <LoaderCircleIcon className="animate-spin" />}
          Save memory and Java
        </Button>
      </Row>
    </Section>
  );
}

function VersionSettings({ server, active }: { server: ServerConfig; active: boolean }) {
  const [snapshots, setSnapshots] = useState(false);
  const versions = useVersions(server.platform, snapshots);
  const change = useChangeVersion();
  const settings = useSettings();
  // The backend only backs up a server that has a world (has been started).
  const autoBackup = (settings.data?.backupBeforeUpdate ?? true) && server.lastStartedAt !== null;
  const [target, setTarget] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const list = versions.data ?? [];
  const selected = target ?? server.mcVersion;
  // The list is newest first, so a higher index is an older version.
  const currentIndex = list.findIndex((v) => v.id === server.mcVersion);
  const targetIndex = list.findIndex((v) => v.id === selected);
  const downgrade = currentIndex !== -1 && targetIndex > currentIndex;
  const install = server.install;

  function confirm() {
    // The backup can take a while for big worlds.
    const toastId = autoBackup ? toast.loading("Backing up the world…") : undefined;
    change.mutate(
      { id: server.id, version: selected },
      {
        onSuccess: () => {
          setTarget(null);
          toast.success(`Switched to ${selected}. It's installed on the next start.`, {
            id: toastId,
          });
        },
        onError: (e) => toast.error(errorMessage(e), { id: toastId }),
      },
    );
  }

  return (
    <Section title="Minecraft version">
      <Row
        title={`${platformName(server.platform)} ${server.mcVersion}`}
        badge={
          isInstalled(server) &&
          install?.experimental && (
            <span className="bg-amber-bg text-amber-text rounded-[3px] px-1.5 py-0.5 text-[10px] font-extrabold tracking-[0.08em] uppercase">
              Experimental build
            </span>
          )
        }
        description={
          isInstalled(server) && install
            ? [install.details, `Java ${install.javaMajor}`].filter(Boolean).join(" · ")
            : "Installed the next time the server starts."
        }
      />
      <Row>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={selected}
            onValueChange={setTarget}
            disabled={versions.isPending || active}
          >
            <SelectTrigger
              aria-label="Minecraft version"
              className="bg-rail dark:bg-rail border-border-strong w-56 rounded data-[size=default]:h-10"
            >
              <SelectValue placeholder="Loading versions…" />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {/* Keep the current version selectable even if the list lacks it. */}
              {currentIndex === -1 && (
                <SelectItem value={server.mcVersion}>{server.mcVersion}</SelectItem>
              )}
              {list.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.id}
                  {v.id === server.mcVersion && (
                    <span className="text-muted-foreground"> (current)</span>
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            className="h-10"
            disabled={active || selected === server.mcVersion || change.isPending}
            onClick={() => setConfirming(true)}
          >
            Change version
          </Button>
        </div>
        <label className="text-muted-foreground flex w-fit items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={snapshots}
            onChange={(e) => setSnapshots(e.target.checked)}
            className="accent-green size-3.5"
          />
          Show snapshots and pre-releases
        </label>
        {active && (
          <p className="text-muted-foreground text-[13px]">
            Stop the server to change its version.
          </p>
        )}
        {versions.error && (
          <p className="text-red-soft text-[13px]">{errorMessage(versions.error)}</p>
        )}
      </Row>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {downgrade ? "Go back" : "Switch"} to {selected}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {downgrade ? (
                  <p className="text-destructive">
                    {selected} is older than {server.mcVersion}. Older versions can't properly load
                    worlds saved by newer ones: blocks, items or whole areas can be lost.
                  </p>
                ) : (
                  <p>
                    On the next start, Minecraft upgrades the world to {selected}. This can't be
                    undone.
                  </p>
                )}
                {autoBackup ? (
                  <p>
                    Faber backs up the world first, so you can go back from the Backups tab if
                    something goes wrong.
                  </p>
                ) : (
                  <p>
                    <strong>Make a backup first</strong> in the Backups tab, so you can go back if
                    something goes wrong.
                  </p>
                )}
                {server.platform !== "vanilla" && (
                  <p>
                    {server.platform === "paper" ? "Plugins" : "Mods"} may need updates for the new
                    version too.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-between">
            <Button
              variant="outline"
              onClick={() =>
                api.openServerFolder(server.id).catch((e) => toast.error(errorMessage(e)))
              }
            >
              <FolderOpenIcon />
              Open folder
            </Button>
            <div className="flex gap-2">
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant={downgrade ? "destructive" : "default"} onClick={confirm}>
                Switch to {selected}
              </AlertDialogAction>
            </div>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

function AutoRestart({ server }: { server: ServerConfig }) {
  const set = useSetAutoRestart();
  return (
    <Row
      title="Restart after a crash"
      description="Starts the server again by itself. If it crashes 3 times within 10 minutes, it stays stopped so you can look at the logs."
      control={
        <Switch
          size="lg"
          aria-label="Restart after a crash"
          checked={server.autoRestart}
          disabled={set.isPending}
          onCheckedChange={(enabled) =>
            set.mutate({ id: server.id, enabled }, { onError: (e) => toast.error(errorMessage(e)) })
          }
        />
      }
    />
  );
}

function StartWithApp({ server }: { server: ServerConfig }) {
  const set = useSetStartWithApp();
  return (
    <Row
      title="Start when Faber opens"
      description={`Starts the server as soon as Faber opens. With "${START_AT_LOGIN_LABEL}" in Settings, that's when the computer starts.`}
      control={
        <Switch
          size="lg"
          aria-label="Start when Faber opens"
          checked={server.startWithApp}
          disabled={set.isPending}
          onCheckedChange={(enabled) =>
            set.mutate({ id: server.id, enabled }, { onError: (e) => toast.error(errorMessage(e)) })
          }
        />
      }
    />
  );
}

export default function ServerSetup({
  server,
  status,
}: {
  server: ServerConfig;
  status: ServerStatus;
}) {
  const active = isActive(status);
  return (
    <>
      {/* `key` resets the form when the saved values change. */}
      <LaunchSettings
        key={`${server.memoryMb}|${server.jvmArgs}|${server.install?.mcVersion}`}
        server={server}
        active={active}
      />
      <Section title="Keeping it running">
        <AutoRestart server={server} />
        <StartWithApp server={server} />
      </Section>
      <VersionSettings server={server} active={active} />
    </>
  );
}
